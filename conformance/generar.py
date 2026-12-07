"""Genera los vectores de conformidad de PACAI UI Lang 1.0 con el motor de referencia (Python, AlfalfaCode).

    python conformance/generar.py --alfalfa /ruta/a/AlfalfaCode

Lee `conformance/casos/*.json` y, además, los bloques de UI Lang que hay en las pruebas del motor
(`tests/test_pacai_ui_lang.py`). Escribe `conformance/vectores/*.json`. Cada implementación (TypeScript, Swift…) tiene que
reproducir exactamente los nodos, las publicaciones del streaming y el prompt; de los diagnósticos, la línea, el id y,
salvo los mensajes del validador de JSON Schema, el texto.
"""
from __future__ import annotations

import argparse
import ast
import json
import subprocess
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parent


def catalogo_de(nombre: str):
    from alfalfa.pacai.ui import Catalogo

    componentes = {}
    if nombre == 'base+metric':
        componentes = json.loads((RAIZ.parent / 'spec' / 'catalogos' / 'metric.json').read_text(encoding='utf-8'))
    elif nombre != 'base':
        raise SystemExit(f'catálogo desconocido: {nombre}')
    return Catalogo.de({'components': componentes} if componentes else None, entorno={})


def diag(d) -> list:
    return [d.linea, d.ident, d.motivo]


def alta(caso: dict) -> dict:
    from alfalfa.pacai.ui_lang import Flujo

    cat = catalogo_de(caso.get('catalogo', 'base+metric'))
    texto = caso['texto']
    salida = {}
    # De una vez.
    flujo = Flujo(cat)
    flujo.alimentar(texto if texto.endswith('\n') else texto + '\n')
    nodos, diagnosticos = flujo.cerrar()
    salida['nodos'] = nodos
    salida['diagnosticos'] = [diag(d) for d in diagnosticos]
    salida['reparaciones'] = list(flujo.reparaciones)
    salida['peticion'] = flujo.peticion(diagnosticos) if diagnosticos else None
    # Línea a línea y en trozos de 7 caracteres: las publicaciones de cada `alimentar`.
    for nombre, trozos in (('por_lineas', [x + '\n' for x in texto.split('\n')]),
                           ('por_trozos_7', [texto[i:i + 7] for i in range(0, len(texto), 7)])):
        flujo = Flujo(cat)
        publicaciones = [flujo.alimentar(t) for t in trozos]
        final, diagnosticos = flujo.cerrar()
        salida[nombre] = {'trozos': trozos, 'publicaciones': publicaciones, 'nodos': final,
                          'diagnosticos': [diag(d) for d in diagnosticos]}
    if caso.get('reintento') is not None:
        flujo = Flujo(cat)
        flujo.alimentar(texto if texto.endswith('\n') else texto + '\n')
        flujo.cerrar()
        nodos, diagnosticos = flujo.reintentar(caso['reintento'])
        salida['reintento'] = {'nodos': nodos, 'diagnosticos': [diag(d) for d in diagnosticos]}
    return salida


def cambio(caso: dict) -> dict:
    from alfalfa.pacai.ui_lang import aplicar_cambio, traducir

    cat = catalogo_de(caso.get('catalogo', 'base+metric'))
    nodos, diagnosticos = traducir(caso['base'], cat)
    assert nodos and not diagnosticos, (caso['nombre'], diagnosticos)
    resultado, diagnosticos = aplicar_cambio({n['id']: n for n in nodos}, caso['texto'], cat)
    if resultado is None:
        return {'base': nodos, 'ok': False, 'diagnosticos': [diag(d) for d in diagnosticos]}
    return {'base': nodos, 'ok': True, 'nodos': list(resultado.nodos.values()), 'actualizados': resultado.actualizados,
            'borrados': resultado.borrados, 'avisos': resultado.avisos,
            'diagnosticos': [diag(d) for d in diagnosticos]}


def sesion(caso: dict) -> dict:
    from alfalfa.pacai.ui import Vistas, partir

    cat = catalogo_de(caso.get('catalogo', 'base+metric'))
    vistas = Vistas(cat)
    turnos = []
    for texto in caso['turnos']:
        trozos = []
        for trozo in partir(texto, lang=True):
            if trozo[0] == 'text':
                trozos.append({'tipo': 'texto', 'texto': trozo[1]})
                continue
            attrs, lineas = trozo[1], trozo[2]
            if not attrs.get('lang'):
                trozos.append({'tipo': 'json', 'attrs': attrs, 'lineas': lineas})
                continue
            data, errores = vistas.aplicar_lang(attrs, lineas)
            trozos.append({'tipo': 'ui', 'attrs': attrs, 'lineas': lineas, 'data': data, 'errores': errores,
                           'reparaciones': list(vistas.reparaciones)})
        turnos.append(trozos)
    return {'turnos': turnos}


def conversacion(caso: dict) -> dict:
    """El ciclo de una conversación como lo hace el motor (`TransportePacai` y el runtime): antes de cada mensaje del
    usuario o de cada acción, la pantalla actual si el modelo no la tiene ya en el historial con esa revisión
    (`pantalla_para_el_modelo`); después, la línea de idioma; una acción `send` llega como `accion_para_el_modelo`.
    Cada respuesta del modelo se aplica a las vistas. Devuelve los mensajes que ve el modelo y lo que se aplicó."""
    from alfalfa.pacai.ui import Vistas, accion_para_el_modelo, partir
    from alfalfa.pacai.ui_lang import LINEA_IDIOMA, cabecera_de_pantalla, pantalla_para_el_modelo

    cat = catalogo_de(caso.get('catalogo', 'base+metric'))
    vistas = Vistas(cat)
    mensajes: list[dict] = []
    pasos = []

    def pantalla(vista):
        nombre = vista or vistas.ultima
        if not nombre or nombre not in vistas.vistas:
            return ''
        rev = vistas.rev(nombre)
        cabecera = cabecera_de_pantalla(nombre, rev)
        if any(m['role'] == 'user' and cabecera in m['content'] for m in mensajes):
            return ''
        return pantalla_para_el_modelo(nombre, rev, vistas.resumen_lang(nombre))

    for evento in caso['eventos']:
        antes = len(mensajes)
        aplicado = []
        if evento['tipo'] in ('usuario', 'accion'):
            if evento['tipo'] == 'usuario':
                texto, vista = evento['texto'], None
            else:
                data = evento['data']
                texto = accion_para_el_modelo(evento.get('textos', []), data, vistas.rev(data['view']), '')
                vista = data['view'] if data['view'] in vistas.vistas else None
            previa = pantalla(vista)
            if previa:
                mensajes.append({'role': 'user', 'content': previa})
            mensajes.append({'role': 'user', 'content': texto})
            mensajes.append({'role': 'user', 'content': LINEA_IDIOMA})
        else:                                   # la respuesta del modelo
            mensajes.append({'role': 'assistant', 'content': evento['texto']})
            for trozo in partir(evento['texto'], lang=True):
                if trozo[0] == 'ui' and trozo[1].get('lang'):
                    data, errores = vistas.aplicar_lang(trozo[1], trozo[2])
                    aplicado.append({'data': data, 'errores': errores, 'reparaciones': list(vistas.reparaciones)})
        pasos.append({'mensajes': mensajes[antes:], 'aplicado': aplicado})
    return {'pasos': pasos}


def piezas_de_conversacion(caso: dict) -> dict:
    """Las funciones sueltas: la cabecera y la pantalla para el modelo, la línea de idioma y el texto de una acción."""
    from alfalfa.pacai.ui import accion_para_el_modelo
    from alfalfa.pacai.ui_lang import LINEA_IDIOMA, cabecera_de_pantalla, pantalla_para_el_modelo

    return {'linea_idioma': LINEA_IDIOMA,
            'cabecera': cabecera_de_pantalla(caso['vista'], caso['rev']),
            'pantalla': pantalla_para_el_modelo(caso['vista'], caso['rev'], caso['lineas']),
            'acciones': [accion_para_el_modelo(a.get('textos', []), a['data'], a.get('rev_actual'), a.get('pantalla', ''))
                         for a in caso['acciones']]}


def prompt(caso: dict) -> dict:
    cat = catalogo_de(caso.get('catalogo', 'base+metric'))
    return {'prompt': cat.manual()}


def de_las_pruebas(alfalfa: Path) -> list[dict]:
    """Los bloques de UI Lang que usan las pruebas del motor: cada cadena con una línea que empieza por `root `."""
    arbol = ast.parse((alfalfa / 'tests' / 'test_pacai_ui_lang.py').read_text(encoding='utf-8'))
    vistos, casos = set(), []
    for nodo in ast.walk(arbol):
        if isinstance(nodo, ast.Constant) and isinstance(nodo.value, str) and '\n' in nodo.value.strip():
            texto = nodo.value.strip('\n')
            if any(x.lstrip().startswith('root ') for x in texto.split('\n')) and texto not in vistos:
                vistos.add(texto)
                casos.append({'nombre': f'pruebas-{len(casos) + 1:03d}', 'tipo': 'alta', 'texto': texto})
    return casos


def main() -> None:
    a = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    a.add_argument('--alfalfa', required=True, type=Path, help='checkout de AlfalfaCode (la referencia)')
    a.add_argument('--casos', type=Path, default=RAIZ / 'casos', help='carpeta con los casos (*.json)')
    a.add_argument('--salida', type=Path, default=RAIZ / 'vectores', help='carpeta de los vectores')
    a.add_argument('--sin-pruebas', action='store_true', help='sin los bloques de las pruebas del motor')
    op = a.parse_args()
    sys.path.insert(0, str(op.alfalfa))
    import alfalfa

    version = subprocess.run(['git', '-C', str(op.alfalfa), 'rev-parse', 'HEAD'], capture_output=True,
                             text=True).stdout.strip()
    grupos: dict[str, list[dict]] = {}
    for fichero in sorted(op.casos.glob('*.json')):
        for caso in json.loads(fichero.read_text(encoding='utf-8')):
            grupos.setdefault(fichero.stem, []).append(caso)
    if not op.sin_pruebas:
        grupos['pruebas-del-motor'] = de_las_pruebas(op.alfalfa)
    hacer = {'alta': alta, 'cambio': cambio, 'sesion': sesion, 'prompt': prompt, 'conversacion': conversacion,
             'piezas_conversacion': piezas_de_conversacion}
    destino = op.salida
    destino.mkdir(exist_ok=True)
    total = 0
    for grupo, casos in grupos.items():
        vectores = []
        for caso in casos:
            vectores.append({**caso, 'esperado': hacer[caso['tipo']](caso)})
        (destino / f'{grupo}.json').write_text(
            json.dumps({'referencia': f'AlfalfaCode {alfalfa.__version__} ({version[:12]})', 'vectores': vectores},
                       ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
        total += len(vectores)
        print(f'{grupo}: {len(vectores)}')
    print(f'{total} vectores · AlfalfaCode {alfalfa.__version__} ({version[:12]})')


if __name__ == '__main__':
    main()
