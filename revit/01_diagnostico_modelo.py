# -*- coding: utf-8 -*-
# ETAPA 1 - DIAGNOSTICO DO MODELO (somente leitura, NAO altera nada no projeto)
# Uso: Revit > Gerenciar > Dynamo > Novo > adicionar no "Python Script" > colar este codigo
#      > ligar a saida num no "Watch" > Executar.
# Gera o arquivo "diagnostico_revit.txt" na sua Area de Trabalho.

import clr, os, io
clr.AddReference('RevitServices')
from RevitServices.Persistence import DocumentManager
clr.AddReference('RevitAPI')
from Autodesk.Revit.DB import *
from Autodesk.Revit.DB.Plumbing import PipeType, PipingSystemType

doc = DocumentManager.Instance.CurrentDBDocument
out = []

def m(v):
    return round(v * 0.3048, 3)

def pstr(el, bip):
    try:
        p = el.get_Parameter(bip)
        return p.AsString() if p else ""
    except:
        return ""

def secao(titulo, func):
    out.append("")
    out.append("== " + titulo + " ==")
    try:
        func()
    except Exception as e:
        out.append("ERRO NA SECAO: " + str(e))

out.append("ARQUIVO: " + doc.Title)
out.append("UNIDADES: metros (coordenadas internas do projeto)")

def niveis():
    for l in sorted(FilteredElementCollector(doc).OfClass(Level), key=lambda x: x.Elevation):
        out.append("%s | cota %.3f m | id %s" % (l.Name, m(l.Elevation), l.Id))

def vinculos():
    for li in FilteredElementCollector(doc).OfClass(RevitLinkInstance):
        out.append("VINCULO: %s" % li.Name)
    out.append("(se a arquitetura estiver vinculada, os ambientes estao no vinculo)")

def ambientes():
    for r in FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_Rooms).WhereElementIsNotElementType():
        if r.Area <= 0:
            continue
        nome = pstr(r, BuiltInParameter.ROOM_NAME)
        nv = r.Level.Name if r.Level else "?"
        bb = r.get_BoundingBox(None)
        caixa = ""
        if bb:
            caixa = "min(%.2f, %.2f) max(%.2f, %.2f)" % (m(bb.Min.X), m(bb.Min.Y), m(bb.Max.X), m(bb.Max.Y))
        out.append("%s | %s | %.2f m2 | %s | id %s" % (nome, nv, r.Area * 0.092903, caixa, r.Id))

def aparelhos():
    for fi in FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_PlumbingFixtures).WhereElementIsNotElementType():
        sym = doc.GetElement(fi.GetTypeId())
        fam = sym.FamilyName if sym else "?"
        tipo = pstr(sym, BuiltInParameter.SYMBOL_NAME_PARAM) if sym else "?"
        pt = fi.Location.Point if hasattr(fi.Location, "Point") else None
        nv = doc.GetElement(fi.LevelId).Name if fi.LevelId and fi.LevelId != ElementId.InvalidElementId else "?"
        cons = 0
        try:
            cons = fi.MEPModel.ConnectorManager.Connectors.Size
        except:
            pass
        pos = "(%.2f, %.2f, %.2f)" % (m(pt.X), m(pt.Y), m(pt.Z)) if pt else "(?)"
        out.append("%s : %s | %s | %s | conectores MEP: %s | id %s" % (fam, tipo, nv, pos, cons, fi.Id))

def familias_carregadas():
    cats = [BuiltInCategory.OST_PlumbingFixtures, BuiltInCategory.OST_PipeFitting,
            BuiltInCategory.OST_PipeAccessory, BuiltInCategory.OST_MechanicalEquipment]
    for c in cats:
        nomes = set()
        for s in FilteredElementCollector(doc).OfCategory(c).WhereElementIsElementType():
            nomes.add(s.FamilyName + " : " + pstr(s, BuiltInParameter.SYMBOL_NAME_PARAM))
        out.append("[%s] %d tipos" % (str(c), len(nomes)))
        for n in sorted(nomes):
            out.append("   " + n)

def tipos_tubo():
    for t in FilteredElementCollector(doc).OfClass(PipeType):
        out.append("TIPO DE TUBO: %s | id %s" % (pstr(t, BuiltInParameter.SYMBOL_NAME_PARAM), t.Id))
    for s in FilteredElementCollector(doc).OfClass(PipingSystemType):
        out.append("SISTEMA: %s | classificacao %s | id %s" % (pstr(s, BuiltInParameter.SYMBOL_NAME_PARAM), s.SystemClassification, s.Id))

def existentes():
    n = FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_PipeCurves).WhereElementIsNotElementType().GetElementCount()
    out.append("Tubos ja modelados: %d" % n)
    w = FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_Walls).WhereElementIsNotElementType().GetElementCount()
    out.append("Paredes: %d" % w)
    f = FilteredElementCollector(doc).OfCategory(BuiltInCategory.OST_Floors).WhereElementIsNotElementType().GetElementCount()
    out.append("Pisos/lajes: %d" % f)

secao("NIVEIS", niveis)
secao("VINCULOS", vinculos)
secao("AMBIENTES", ambientes)
secao("APARELHOS SANITARIOS NO MODELO", aparelhos)
secao("FAMILIAS HIDRAULICAS CARREGADAS", familias_carregadas)
secao("TIPOS DE TUBO E SISTEMAS", tipos_tubo)
secao("ELEMENTOS EXISTENTES", existentes)

texto = "\n".join(out)
caminho = os.path.join(os.path.expanduser("~"), "Desktop", "diagnostico_revit.txt")
try:
    with io.open(caminho, "w", encoding="utf-8") as f:
        f.write(texto)
    texto = "Salvo em: " + caminho + "\n\n" + texto
except Exception as e:
    texto = "Nao consegui salvar o txt (" + str(e) + "). Copie o texto abaixo:\n\n" + texto

OUT = texto
