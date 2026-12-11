#!/usr/bin/env python3
"""Builds docs/faq/R+_Guia_y_FAQ.pdf from the live screenshots in docs/faq/img.

  python3 docs/faq/generar_faq.py

Screenshots come from docs/faq/capturas/capturar.mjs (real app, DEMO patients,
local Nube Worker). A missing picture is skipped and listed at the end.
"""
import os
import sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pdfkit import *  # noqa: F401,F403
from mes import seccion_mes  # noqa: E402
from ios_app import seccion_ios, errores_ios  # noqa: E402
from uso import (seccion_lista, seccion_expediente, seccion_ic, seccion_lab, seccion_manejo,  # noqa: E402
                 seccion_agenda, seccion_ajustes, seccion_ayuda, seccion_tips)

ASISTENTE_URL = 'https://claude.ai/artifact/HqReWPmorLfJo6WCJGtruL'
VERSION = '8.6.2'
FECHA = 'diciembre 2026'
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'R+_Guia_y_FAQ.pdf')

toc = []
story = []


def add(x):
    if isinstance(x, (list, tuple)):
        story.extend(x)
    else:
        story.append(x)


# ── Portada ──────────────────────────────────────────────────────────────
def portada():
    add([Spacer(1, 30 * mm), Anchor('portada', 'Portada', 0),
         P('R+', 'title'), Spacer(1, 2), P('Guía completa: cómo usar R+, Nube y qué hacer cuando algo falla', 'h1'),
         P(f'Versión de la app: {VERSION} · Actualizado: {FECHA}', 'subtitle'), Spacer(1, 10 * mm)])
    add(box([
        'Si algo no funciona, ve primero a ' + link('antes', 'Antes de escribirme: revisión de 2 minutos') + '.',
        'Si el problema es de sincronización (no ves pacientes de tu equipo, ícono en rojo, «Cambios en espera»), ve a '
        + link('fallas-nube', 'Nube: errores y cómo arreglarlos') + '.',
        'Si es día 1 del mes (o los primeros días), lee ' + link('mes', 'El cambio de mes (día 1)') + '.',
        'Para aprender a usar toda la app: empieza en ' + link('pantalla', 'Conoce la pantalla') + ' y sigue por capítulos (lista de pacientes, expediente, '
        'Interconsulta, laboratorio, manejo, agenda, ajustes). Lo más útil en poco espacio: ' + link('tips', 'Tips y trucos') + '.',
        'Si usas la app del iPhone o iPad, ve a ' + link('ios', 'R+ iOS (app)') + '.',
        'Todo el texto <font color="#0f766e"><u>subrayado en verde</u></font> es un enlace: tócalo para saltar a esa sección. '
        'Al pie de cada página está «↑ Volver al índice».',
    ], 'info', 'Cómo usar esta guía'))
    add(box('Todas las imágenes son capturas reales de la app con pacientes de prueba (DEMO). '
            'El <font color="#be123c"><b>recuadro rojo con número</b></font> marca el botón que tienes que tocar en ese paso; '
            'el número coincide con el orden de los pasos.', 'info', 'Sobre las capturas'))


# ── Índice (placeholder; filled after the story is built) ──────────────────
def indice(entries):
    out = [PageBreak(), Anchor('indice', 'Índice', 0), P('Índice', 'h1')]
    for level, key, title in entries:
        out.append(P(link(key, title), 'toc1' if level == 0 else 'toc2'))
    return out


# ── 1. Antes de escribirme ────────────────────────────────────────────────
def antes():
    add(h1('antes', '1. Antes de escribirme: revisión de 2 minutos', toc))
    add([P('La mayoría de los problemas se arreglan solos o con uno de estos pasos. Hazlos en orden y '
           'solo si nada funciona, escríbeme (en ' + link('reportar', 'Cómo reportarme un problema') + ' está qué mandarme).')])
    add(table([
        ['#', 'Revisa', 'Si está mal, haz esto'],
        ['1', '¿Tienes internet? (abre cualquier página)', 'Conecta Wi-Fi/VPN del hospital. R+ guarda todo en tu equipo mientras tanto: no pierdes nada.'],
        ['2', 'Color del ícono de Nube (arriba a la derecha, el de wifi)', 'Verde = al día. Ámbar/rojo = ve a ' + link('nube-estados', 'Cómo saber si Nube está al día') + '.'],
        ['3', 'Toca el ícono de Nube → «Sincronizar»', 'Espera 10–20 s. Si no cambia, abre ' + link('diagnostico', 'Diagnóstico Nube') + ' y toca «Reintentar ahora».'],
        ['4', '¿Te pide iniciar sesión?', 'Entra con tu @usuario. Si olvidaste la contraseña: ' + link('sesion', 'Sesión expirada / olvidé mi contraseña') + '.'],
        ['5', '¿No ves a un paciente que tu compañero sí ve?', 'Revisa filtros y equipo: ' + link('no-veo', '«No veo los pacientes de mi compañero»') + '.'],
        ['6', '¿Es día 1–2 del mes?', 'Lee ' + link('mes', 'El cambio de mes') + ': la sala cambia cada mes.'],
        ['7', '¿Tu versión está al día?', 'Ajustes → Aplicación → «Buscar actualizaciones…». Ver ' + link('actualizar', 'Actualizaciones') + '.'],
        ['8', '¿Sigue igual?', 'Cierra R+ por completo y ábrelo de nuevo (Mac: ⌘Q; Windows: cerrar ventana).'],
        ['9', '¿El problema es en la app del iPhone o iPad?', 'Ve a ' + link('ios-sync', 'R+ iOS: sincronización') + ' y ' + link('f-ios', 'errores de R+ iOS') + '.'],
    ], [8 * mm, 58 * mm, CONTENT_W - 66 * mm]))
    add(box('Escribe tu duda o pega el error en el asistente ' + '<a href="' + ASISTENTE_URL + '" color="#0f766e"><u>R+ · Soporte</u></a>' + ': te dice qué sección de esta guía lo arregla '
            'y, si no está aquí, me manda el reporte con todo lo necesario.', 'info', 'Asistente en línea'))
    add(box([
        'El problema sigue después de estos pasos.',
        'Diagnóstico Nube dice lo mismo por más de 5 minutos con internet funcionando.',
        'Ves datos de un paciente que no corresponden (datos cruzados entre pacientes).',
        'La app no abre o se cierra sola al iniciar dos veces seguidas.',
    ], 'stop'))


# ── 2. Instalación y actualizaciones ──────────────────────────────────────
def instalar():
    add(h1('instalar', '2. Instalación y actualizaciones', toc))
    add(h2('instalar-mac', 'Instalar en Mac o Windows', toc))
    add(bullets([
        'Descarga desde la página de <i>Releases</i> de R+ (te paso el enlace). Mac con M1/M2/M3/M4: <b>arm64.dmg</b>; Mac Intel: <b>x64.dmg</b>; Windows: <b>x64.exe</b>.',
        'Mac: abre el .dmg y arrastra R+ a <b>Aplicaciones</b>. Si dice «desarrollador no identificado»: clic derecho en R+ → <b>Abrir</b> → <b>Abrir</b>.',
        'Windows: si SmartScreen avisa, <b>Más información</b> → <b>Ejecutar de todas formas</b>.',
    ]))
    add(h2('actualizar', 'Actualizaciones', toc))
    add(bullets([
        'R+ busca actualizaciones sola al abrir. Cuando hay una, aparece «Descargando actualización…» y luego <b>Instalar y reiniciar</b>.',
        'Para buscar a mano: <b>Ajustes (engrane) → Aplicación → Buscar actualizaciones…</b>',
        'Si aparece <b>«Actualización requerida»</b> no se puede cerrar: tu versión es demasiado vieja para Nube. Actualiza; tus datos se conservan.',
        'Mantén a todo el equipo en la misma versión: un equipo con R+ viejo puede atorar la sincronización de toda la sala.',
    ]))
    add(img('72-ajustes-04-aplicacion', 'Ajustes → Aplicación: buscar actualizaciones, canal, reinstalar o volver a una versión estable.'))
    add(box('Si después de actualizar algo dejó de funcionar: <b>Ajustes → Aplicación → Si algo falla → Restaurar versión estable</b>, '
            'elige la versión anterior y avísame qué pasó.', 'tip'))


# ── 3. Primer uso ─────────────────────────────────────────────────────────
def primer_uso():
    add(h1('primer-uso', '3. Primer uso: crear tu cuenta y entrar a tu sala', toc))
    add([P('La primera vez R+ te pregunta cómo lo vas a usar. Para trabajar con tu equipo elige Nube. '
           'Si ya tienes cuenta (por ejemplo, la creaste en otra computadora), elige «Ya tengo cuenta».')])
    add(steps([
        ('Elige <b>Guardia con R+ Cloud</b> (o «Ya tengo cuenta» si ya te registraste antes).', '05-inicio-01-modo'),
        ('Escribe tu <b>@usuario</b>: minúsculas, sin espacios, sin acentos y sin «Dr.». Toca <b>Siguiente</b>.', '05-inicio-02-usuario'),
        ('Escribe tu <b>nombre en guardia</b> (así te ven en el censo y las entregas). <b>Siguiente</b>.', '05-inicio-03-nombre'),
        ('Elige tu <b>rango</b>, tu <b>rotación/sala</b> y una <b>contraseña de Nube</b>. Toca <b>Guardar perfil</b>.', '05-inicio-04-rango-sala'),
        ('Aparece tu <b>código de recuperación</b>. <b>Cópialo y guárdalo</b> (notas del celular, foto). Marca «Lo guardé en un lugar seguro» y <b>Continuar</b>. '
         'No se vuelve a mostrar y es la única forma de recuperar tu cuenta sin mí.', '05-inicio-05-codigo'),
        ('Listo. Si eres R1–R3, toca <b>Abrir Mi rotación</b> para unirte a tu equipo (siguiente sección).', '05-inicio-06-listo'),
    ]))
    add(h2('equipo', 'Unirte o crear tu equipo', toc))
    add([P('El equipo decide qué pacientes ves y a qué sala se sincronizan. Normalmente <b>el R2 líder crea el equipo</b> y los demás se unen.')])
    add(steps([
        ('En <b>Mi rotación</b>: si tu equipo ya existe, toca <b>Unirme</b> junto a su nombre. Si no existe y eres líder, toca <b>Crear equipo</b>.', '10-equipo-01-mi-rotacion'),
        ('Para crear: elige la sala, escribe el nombre del equipo y tu letra de ciclo, y toca <b>Crear equipo</b>.', '10-equipo-02-crear'),
        ('Tus compañeros ya pueden verlo y tocar <b>Unirme</b> desde su computadora.', '94-comp-01-unirme', 'Así lo ve tu compañero en su computadora.'),
    ]))
    add(box('¿No aparece tu equipo para unirte? Espera 20 s con internet, cierra y vuelve a abrir Mi rotación. '
            'Si sigue sin aparecer, confirma que tú y el líder eligieron la <b>misma sala</b> (Mi perfil → Sala de guardia).', 'tip'))


# ── 4. Conoce la pantalla ─────────────────────────────────────────────────
def pantalla():
    add(h1('pantalla', '4. Conoce la pantalla', toc))
    add(img('20-pantalla-01-barra', 'La barra superior. Los números se explican en la tabla.'))
    add(table([
        ['#', 'Botón', 'Para qué sirve'],
        ['1', 'Área (Paciente / Laboratorio / Manejo / Agenda)', 'Cambia de sección. Atajos ⌘1–⌘4 (Ctrl en Windows). Al lado están las sub-pestañas.'],
        ['2', 'Lupa «Ir a…» (⌘K)', 'Busca pacientes, secciones o acciones («labs», «exportar», «pendiente»).'],
        ['3', 'Censo', 'Vista previa y PDF del censo de la sala. Ver ' + link('censo', 'Censo en PDF') + '.'],
        ['4', 'Modo: Sala · IC · Guardia', 'Sala = día normal; IC = Interconsultas; Guardia = tablero de la noche y entregas.'],
        ['5', 'Nube (ícono wifi)', 'Estado de sincronización. Verde = al día. Ver ' + link('nube', 'Modo Nube') + '.'],
        ['6', 'Mi perfil', 'Sala de guardia, equipo, firma en documentos, cuenta.'],
        ['7', 'Ajustes (engrane)', 'Respaldos, laboratorio, documentos, seguridad, actualizaciones.'],
    ], [8 * mm, 52 * mm, CONTENT_W - 60 * mm]))
    add(h2('camas', 'Inicio de la sala (tarjetas de camas)', toc))
    add(img('20-pantalla-02-camas', 'Inicio en modo Sala: una tarjeta por paciente. (1) «Actualizar labs» del equipo; (2) «+ Agregar» paciente. '
            'Con un paciente abierto, Esc vuelve a las tarjetas.'))
    add(h2('resumen', 'Resumen del paciente', toc))
    add(img('20-pantalla-03-resumen', 'Resumen: signos rápidos, labs fuera de rango del día, cultivos, medicamentos y pendientes en una sola vista.'))
    add(h2('atajos', 'Buscador y atajos de teclado', toc))
    add(img('20-pantalla-04-buscador', '⌘K (Ctrl+K): escribe una acción o el nombre del paciente y presiona Enter.', max_h=80 * mm))
    add(img('20-pantalla-05-atajos', '⌘/ (Ctrl+/) abre la hoja completa de atajos.', max_h=80 * mm))
    add(table([
        ['Atajo', 'Qué hace', 'Atajo', 'Qué hace'],
        ['⌘1 / ⌘2 / ⌘3 / ⌘4', 'Paciente / Laboratorio / Manejo / Agenda', '⌘K', 'Buscar acción o paciente'],
        ['⌘E', 'Estado actual', '⌘T', 'Tendencias → Cultivos → Labs'],
        ['⌘D', 'Datos del paciente', '⌘N', 'Agregar paciente'],
        ['⌘S / ⌘I / ⌘G', 'Modo Sala / IC / Guardia', '⌘↩', 'Volver al Resumen'],
        ['↑ / ↓', 'Paciente anterior / siguiente', 'Esc', 'Cerrar ventana o volver a camas'],
    ], [32 * mm, 52 * mm, 30 * mm, CONTENT_W - 114 * mm]))
    add(P('En Windows usa <b>Ctrl</b> en lugar de <b>⌘</b>. Más atajos y cómo combinarlos: ' + link('tips', 'Tips y trucos') + '.', 'small'))


# ── 5. Uso diario ─────────────────────────────────────────────────────────
def diario():
    add(h1('diario', '6. Uso diario', toc))
    add(h2('agregar', 'Agregar un paciente', toc))
    add([P('Hay dos formas. La más rápida es <b>pegar sus laboratorios</b>: si el expediente no está en el censo, R+ lo agrega solo. '
           'La otra es <b>+ Agregar</b> (⌘N) con el número de registro.')])
    add(steps([
        ('<b>+ Agregar</b> → escribe uno o varios <b>registros</b> y toca <b>Agregar Paciente</b>. R+ consulta el portal de laboratorio y trae los labs.', '25-pac-01-agregar-registro'),
        ('La primera vez que abres un paciente nuevo te pide <b>cuarto</b> y <b>cama</b> («Completar ingreso»). Llénalos y <b>Agregar Paciente</b>.', '25-pac-03-completar-ingreso'),
    ]))
    add(box('Si dice «Falta la dirección del portal de laboratorio»: <b>Ajustes → Laboratorio</b> y pega la dirección del portal (te la paso). '
            'Se guarda solo en tu computadora. Ver ' + link('f-portal', 'errores de labs') + '.', 'tip'))

    add(h2('labs', 'Laboratorios: pegar de SOME', toc))
    add(steps([
        ('Ve a <b>Laboratorio</b> (⌘2) y abre el menú <b>⋯</b>.', '30-labs-01-menu'),
        ('Toca <b>Pegar SOME</b>.', '30-labs-02-pegar-some'),
        ('En SOME copia desde <b>«Expediente:»</b> hasta el final del reporte, pégalo y toca <b>Procesar</b>. Puedes pegar varios días o varios pacientes a la vez.', '30-labs-03-procesar'),
        ('Si el paciente no estaba en tu censo, R+ lo agrega solo (marcado «incompleto») y al abrirlo te pide cuarto y cama. '
         'Si pegas varios pacientes o días, primero te muestra una vista previa para confirmar.', '30-labs-05-resultado'),
        ('Los resultados quedan ordenados por día, con los alterados marcados y el cambio contra la toma previa.', '30-labs-06-dia'),
    ]))
    add([P('<b>Actualizar labs</b> (en Laboratorio o en el inicio de la sala) trae del portal los labs de todos tus pacientes con registro, en un rango de fechas. '
           'El avance aparece en la barra lateral y puedes seguir trabajando.')])
    add(img('30-labs-07-actualizar-labs', 'Actualizar labs: elige pacientes y rango, y toca «Actualizar».', max_h=90 * mm))
    add(img('30-labs-08-tendencias', 'Tendencias (⌘T): valores en el tiempo, fuera de rango y gráfica por analito.', max_h=90 * mm))

    add(h2('manejo', 'Medicamentos (Manejo): importar la receta de SOME', toc))
    add(steps([
        ('Ve a <b>Manejo</b> (⌘3) y toca <b>Importar SOME</b>.', '40-manejo-01-vacio'),
        ('Pega el bloque de indicaciones copiado de SOME (columnas con tabulador) y toca <b>Procesar receta</b>.', '40-manejo-02-pegar'),
        ('Si SOME trae días de antibiótico que R+ no tenía, confirma el día y <b>Guardar</b>.', '40-manejo-03-dias-atb'),
        ('Revisa la lista. <b>Enviar a Estado Actual</b> manda la propuesta de medicamentos y dieta; <b>Egreso</b> arma el texto para la receta de alta.', '40-manejo-04-lista'),
    ]))
    add(box('Estudios y procedimientos de la receta se vuelven <b>pendientes</b> automáticamente. No es un error si «aparecen solos».', 'info'))

    add(h2('estado-actual', 'Estado actual: signos, glucometrías y balance', toc))
    add(steps([
        ('Ve a <b>Paciente → Estado actual</b> (⌘E) y toca <b>Registro manual</b>.', '45-ea-01-panel'),
        ('Llena lo que tengas (basta un dato). El registro tiene pasos (signos, ingresos/egresos, …, Revisar); salta a <b>Revisar</b> en la barra de pasos.', '45-ea-02-registro'),
        ('En Revisar toca <b>Registrar</b> (⌘↵).', '45-ea-02b-revisar'),
        ('Confirma o descarta la dieta y medicamentos propuestos desde Manejo.', '45-ea-03-resultado'),
    ]))

    add(h2('pendientes', 'Pendientes', toc))
    add(steps([
        ('En <b>Paciente → Pendientes</b> toca <b>+ Pendiente</b>.', '50-pend-01-lista'),
        ('Escribe qué hay que hacer, prioridad y fecha límite; <b>Agregar pendiente</b>. Los vencidos salen en el Resumen y en la entrega de guardia.', '50-pend-02-nuevo'),
    ]))

    add(h2('documentos', 'Documentos (.docx)', toc))
    add(img('55-doc-01-listado', 'En modo Sala, el Word sale desde Paciente → Listado → «Generar Listado (.docx)». '
            'En modo IC hay pestañas de Nota e Indicaciones.', max_h=95 * mm))
    add(bullets([
        'Los archivos se guardan en la <b>carpeta de salida</b> (por defecto Descargas). Cámbiala en <b>Ajustes → Documentos → Carpeta de salida</b>.',
        'Si dice «No se guardó el documento: no se eligió carpeta», elige una carpeta en Ajustes → Documentos.',
    ]))
    add(h2('censo', 'Censo en PDF', toc))
    add(steps([
        ('Toca <b>Censo</b> en la barra superior. Elige si incluyes archivados, pancenso (todos los equipos) o labs como diagramas, y toca <b>Vista previa</b>.', '55-doc-02-censo-dialogo'),
        ('Revisa: puedes ocultar columnas y editar celdas con un clic. Toca <b>Generar PDF</b> (o Imprimir).', '55-doc-03-censo-preview'),
    ]))

    add(h2('guardia', 'Guardia y entrega', toc))
    add(steps([
        ('Cambia a modo <b>Guardia</b> (⌘G). Si te lo pide, elige la sala y <b>Empezar guardia</b>.', '60-guardia-00-activar'),
        ('Tablero de la noche: pacientes por equipo con signos alterados y pendientes. Toca un paciente para la entrega.', '60-guardia-01-tablero'),
        ('Llena estado, marcadores (crítico, negativas…), plan de signos y procedimientos, y toca <b>Guardar paciente</b>. '
         'La entrega viaja por Nube al R1 de guardia y a los internos.', '60-guardia-02-entrega'),
    ]))
    add(img('62-guardia-03-barra', 'Barra del censo de guardia: (1) «Labs 3 días», (2) «Cambiar» la sala de esta noche, (3) filtros: Con pendiente, Todos, Ingresos.', max_h=60 * mm))
    add(img('62-guardia-04-labs3d', '«Labs 3 días»: los labs de los últimos 3 días de todo el censo en una tabla. Toca «Censo» para volver.', max_h=95 * mm))
    add(box('La entrega necesita Nube al día en <b>ambas</b> computadoras. Antes de irte, revisa que el ícono de Nube esté verde '
            '(' + link('nube-estados', 'cómo saberlo') + ').', 'warn'))


# ── 6. Nube ───────────────────────────────────────────────────────────────
def nube():
    add(h1('nube', '16. Modo Nube: cómo funciona la sincronización', toc))
    add(bullets([
        'Cada <b>sala</b> tiene <b>una sala Nube por mes</b> (ej. «Sala 1 · Diciembre 2026»). Todos los de la sala entran a la misma.',
        'Cada cambio se guarda <b>primero en tu computadora</b> y luego se envía. Sin internet sigues trabajando; se manda al volver la red.',
        'Las demás computadoras, iPads y celulares de internos reciben los cambios en segundos.',
        'El contenido clínico viaja <b>cifrado</b> con la llave de la sala; el servidor solo ve nombre, cama y servicio.',
        'Si dos personas editan lo mismo, gana el <b>último cambio guardado</b>. Evita editar la misma nota en dos computadoras a la vez.',
    ]))
    add(h2('nube-estados', 'Cómo saber si Nube está al día', toc))
    add(steps([
        ('Toca el <b>ícono de Nube</b> (1). El vistazo muestra el estado (2), tu sala y código, cuántos cambios hay en espera, y los botones '
         '<b>Sincronizar</b> (3) y <b>Abrir panel</b> (4).', '90-nube-01-vistazo'),
        ('<b>Abrir panel</b>: la cadena <b>Internet → Sesión → Sala → En vivo</b> (1) dice dónde está el problema; todo en verde = al día.', '90-nube-02-panel'),
        ('Abajo: <b>Tu sala</b> con el código para invitar (1), <b>Equipo y administración</b> (2) y <b>Detalles técnicos / Diagnóstico</b> (3).', '90-nube-03-tu-sala'),
    ]))
    add(table([
        ['Lo que dice', 'Qué significa', 'Qué hacer'],
        ['Todo al día / Nube al día', 'Tus cambios ya están en la sala.', 'Nada.'],
        ['Enviando… / Sincronizando…', 'Está mandando o bajando cambios.', 'Espera unos segundos.'],
        ['Cambios en espera', 'Hay cambios guardados en tu equipo que no han subido.', 'Revisa internet; toca Sincronizar. Ver ' + link('en-espera', 'Cambios en espera') + '.'],
        ['Reconectando', 'Se cortó el canal en vivo; reintenta solo.', 'Espera 1–2 min. Si no vuelve: Sincronizar.'],
        ['Sin conexión Nube / Hay un problema con Nube', 'No llega al servidor.', 'Sigue ' + link('sin-red', 'Sin internet / sin conexión') + '.'],
        ['Sin sesión', 'No has entrado o tu sesión venció.', 'Entra con tu @usuario: ' + link('sesion', 'Sesión expirada') + '.'],
    ], [46 * mm, 58 * mm, CONTENT_W - 104 * mm]))
    add(h2('nube-vistas', 'Las demás pantallas del panel', toc))
    add(img('90-nube-04-opciones', 'Equipo y administración → Opciones: iPad / R+ Móvil, Equipo, Cuenta, Diagnóstico Nube, Avanzado.', max_h=90 * mm))
    add(img('90-nube-05-equipo', 'Equipo: integrantes, invitar, crear o salir del equipo, «Tengo un código».', max_h=90 * mm))
    add(img('90-nube-07-cuenta', 'Cuenta: generar un código de recuperación nuevo y cerrar sesión de Nube.', max_h=90 * mm))
    add(h2('diagnostico', 'Diagnóstico Nube', toc))
    add([P('Es la herramienta principal para arreglar problemas de sincronización. Ábrelo en: ícono de Nube → <b>Abrir panel</b> → '
           '<b>Detalles técnicos</b> (o Opciones → Diagnóstico Nube).')])
    add(img('90-nube-08-diagnostico-ok', 'Diagnóstico con todo bien: cadena en verde y nada en espera de envío.', max_h=95 * mm))
    add(table([
        ['Botón', 'Para qué'],
        ['Reintentar ahora / Sincronizar ahora', 'Manda lo que está en espera y vuelve a bajar cambios. Siempre es seguro.'],
        ['Cómo arreglar (en cada problema)', 'Abre los pasos específicos para ese problema.'],
        ['Copiar informe', 'Copia un resumen técnico (sin contraseñas) para mandármelo.'],
        ['Forzar sync', 'Hace un ciclo completo de bajada y subida. Úsalo si «Reintentar» no cambió nada.'],
        ['Reenviar censo a salas de equipo', 'Vuelve a mandar tu censo. Úsalo solo si te lo pido.'],
    ], [58 * mm, CONTENT_W - 58 * mm]))
    add(h2('movil', 'R+ Móvil (web)', toc))
    add(P('Es la versión que se abre en Safari, sin instalar. Para capturar en el pase usa ' + link('ios', 'R+ iOS (app)') + '.'))
    add(steps([
        ('En la computadora: Nube → Opciones → <b>iPad / R+ Móvil</b>. Toca <b>Copiar enlace móvil (Nube)</b> (1) o <b>Copiar QR</b> (2). El enlace es permanente y va ligado a tu @usuario.', '97-movil-01-enlace'),
        ('Ábrelo en Safari del iPad → Compartir → <b>Añadir a pantalla de inicio</b>. Verás el censo de tu equipo y labs (solo lectura de labs, sin Word).', '97-movil-02-ipad'),
    ]))
    add(box('«Censo vacío en la nube» en el iPad: deja R+ abierto en la computadora del turno ~20 s con Nube al día y recarga el iPad.', 'tip'))


# ── 7. Nube: errores ──────────────────────────────────────────────────────
def fallas_nube():
    add(h1('fallas-nube', '17. Nube: errores y cómo arreglarlos', toc))
    add([P('Regla de oro: <b>tus cambios nunca se pierden por un error de Nube</b>. Se quedan guardados en tu computadora '
           'y se envían cuando la conexión vuelve. No borres datos ni reinstales para «arreglar» la sincronización.')])

    add(h2('sin-red', 'Sin internet / sin conexión con Nube', toc))
    add(steps([
        ('Puede aparecer el aviso <b>«Error de sincronización»</b>. Léelo y toca <b>Cerrar</b> (1): tus datos siguen guardados en tu computadora. '
         '(Donde dice «Reintentar cola», el botón se llama <b>Reintentar ahora</b>.)', '91-err-red-00-aviso'),
        ('El ícono de Nube se pone en ámbar o rojo (1) y puede salir el aviso «Sin conexión a R+ Cloud» (2).', '91-err-red-01-icono'),
        ('El vistazo dice que hay un problema y cuántos cambios esperan.', '91-err-red-02-vistazo'),
        ('En Diagnóstico la cadena muestra qué eslabón falla (1). Toca <b>Reintentar ahora</b> (2) cuando vuelva la red.', '91-err-red-03-diagnostico'),
        ('En <b>Problemas detectados</b> toca <b>Cómo arreglar</b> (3) para ver los pasos de ese problema.', '91-err-red-04-problemas'),
        ('Sigue los pasos que aparecen.', '91-err-red-05-como-arreglar'),
    ]))
    add(box([
        'Revisa Wi-Fi o cable. Si usas la VPN del hospital, confirma que está conectada.',
        '«Sin contacto estable con Nube» con internet funcionando = la red del hospital bloquea la ruta. Prueba otra red (hotspot del celular) para confirmar.',
        'Cuando vuelva la red: Diagnóstico → <b>Reintentar ahora</b>.',
    ]))

    add(h2('en-espera', 'Cambios en espera (no suben)', toc))
    add(steps([
        ('Si cambiaste algo sin red, el panel lo marca como pendiente de envío.', '92-espera-01-panel'),
        ('En Diagnóstico, <b>En espera de envío</b> (1) dice cuántos cambios esperan y de qué tipo (signos, labs, pendientes…). Si dice «Nada», ya subió todo y el problema es la conexión: sigue con el paso 3.', '92-espera-02-diagnostico'),
        ('Con la red de vuelta, toca <b>Reintentar ahora</b>.', '92-espera-03-reintentar'),
        ('El número baja a «Nada» y el estado vuelve a «Todo al día».', '92-espera-04-al-dia'),
    ]))
    add(box([
        'Si el número no baja: toca <b>Forzar sync</b> una vez.',
        'Si solo quedan <b>labs</b> en espera y tu compañero ya los ve: usa <b>Descartar labs en espera</b> (los labs siguen en tu computadora; solo se descarta el reenvío).',
        'Si dice «Lote demasiado grande» o «Labs en un solo push (R+ antiguo)»: actualiza R+ en <b>todas</b> las computadoras de la sala y luego Reintentar.',
    ]))

    add(h2('err-503', 'Error del servidor (Nube no responde)', toc))
    add(img('93-err-503-01-diagnostico', 'El servidor respondió con error. Casi siempre es temporal.', max_h=95 * mm))
    add(steps([
        ('Espera 2–5 minutos y toca <b>Reintentar ahora</b>.', None),
        ('Si sigue igual más de 5 minutos con internet funcionando, toca <b>Copiar informe</b> y mándamelo.', '93-err-503-02-copiar-informe'),
    ]))

    add(h2('sesion', 'Sesión expirada / olvidé mi contraseña', toc))
    add(steps([
        ('Si tu sesión venció, R+ abre solo el panel para entrar. Escribe tu @usuario (1) y contraseña (2) y toca <b>Entrar</b> (3). '
         'Mientras tanto tus cambios se guardan en tu computadora.', '96-sesion-01-login'),
        ('¿Olvidaste la contraseña? Toca <b>¿Olvidaste tu contraseña?</b> (4): pon tu usuario, tu <b>código de recuperación</b> (R+XXXX-XXXX-XXXX) y una contraseña nueva (mín. 10 caracteres).', '96-sesion-02-recuperar'),
    ]))
    add(box('Al recuperar, te damos un código nuevo y el anterior deja de servir: guárdalo. Si perdiste también el código, escríbeme.', 'warn'))
    add(box('No actives «Recuérdame» en una computadora compartida del hospital.', 'warn', 'Seguridad'))

    add(h2('no-veo', '«No veo los pacientes de mi compañero»', toc))
    add(img('94-comp-02-llegan-pacientes', 'Cuando todo está bien, los pacientes de tu compañero llegan solos en segundos.', max_h=90 * mm))
    add(steps([
        ('Revisa que <b>los dos</b> tengan el ícono de Nube en verde. Si uno no, ese es el que tiene el problema (' + link('nube-estados', 'ver estados') + ').', None),
        ('Revisa que estén en la <b>misma sala</b> y el <b>mismo mes</b>: Nube → panel → Tu sala (nombre y código deben coincidir).', '90-nube-03-tu-sala'),
        ('Revisa los <b>filtros</b> de la lista: toca el ícono de filtro.', '94-comp-03-filtros-boton'),
        ('Elige «Todos» en Equipo o quita el filtro. En escritorio ves el censo completo; los filtros solo ocultan.', '94-comp-04-filtros'),
        ('Revisa que el paciente esté asignado a un equipo de tu sala (el equipo decide a qué sala viaja el paciente).', None),
    ]))

    add(h2('codigo', 'Me salí de la sala / unirse con código', toc))
    add([P('Normalmente no necesitas código: al guardar tu perfil y unirte a tu equipo, R+ te mete solo a la sala del mes. '
           'El campo de código solo aparece si <b>no estás en ninguna sala</b> (por ejemplo, tocaste «Salir de la sala»).')])
    add(steps([
        ('«Salir de la sala» (1) te saca de la sala de este mes. Úsalo solo si de verdad cambiaste de sala.', '95-codigo-00-salir'),
        ('Para volver: pide el <b>Código para invitar</b> a un compañero (está en su panel, «Tu sala»). Escríbelo en <b>Código de sala</b> (1) y toca <b>Unirse con código</b> (2).', '95-codigo-01-unirse'),
        ('Si sale «No hay ninguna sala con ese código», revisa letras y números (0 ≠ O). Si empezó un mes nuevo, el código cambió: pide el nuevo.', '95-codigo-02-error'),
        ('Con el código correcto vuelves a ver la cadena completa en verde.', '95-codigo-03-dentro'),
    ]))

    add(h2('tabla-diag', 'Tabla: mensaje de Diagnóstico → qué hacer', toc))
    rows = [['Mensaje', 'Qué hacer tú', '¿Escribirme?']]
    rows += [
        ['Sin internet', 'Conecta Wi-Fi/VPN. Al volver: Reintentar ahora.', 'No'],
        ['Sin contacto estable con Nube', 'Prueba otra red (hotspot). Si en otra red funciona, es la red del hospital.', 'Si falla en todas las redes'],
        ['Sin sesión en Nube / Sesión expirada o inválida', 'Conexión → Cerrar sesión → entrar de nuevo.', 'Si no recuerdas contraseña ni código'],
        ['Sin sala configurada', 'Mi perfil → toca tu sala; Mi rotación → confirma equipo y sala.', 'No'],
        ['Nube no activa', 'Mi perfil: elige una sala Nube (no «solo este equipo»).', 'No'],
        ['Sync local no enlazado / Sync no está activo / Cliente de Nube no listo', 'Cierra y abre R+; espera 15 s con el panel abierto; si sigue: cerrar sesión y entrar.', 'Si persiste tras reiniciar'],
        ['Cambios pendientes en cola', 'Reintentar ahora → Forzar sync.', 'Si el número no baja en 10 min'],
        ['Labs atorados en cola', 'Forzar sync una vez → Descartar labs en espera.', 'No'],
        ['Lote demasiado grande / Labs en un solo push (R+ antiguo)', 'Actualiza R+ en todas las computadoras de la sala; Reintentar.', 'Si ya todas están actualizadas'],
        ['Revisión desactualizada', 'Forzar sync. No edites al mismo paciente en dos computadoras a la vez.', 'Si se repite en bucle'],
        ['Error en canal en vivo / Canal en vivo interrumpido', 'Normal con red intermitente; espera 1–2 min.', 'No'],
        ['Envío / Descarga desde Nube falló', 'Reintentar ahora; revisa internet y sesión.', 'Si dura más de 5 min'],
        ['Error de sincronización (genérico)', 'Forzar sync; cerrar sesión y entrar.', 'Sí, con «Copiar informe»'],
    ]
    add(table(rows, [52 * mm, CONTENT_W - 84 * mm, 32 * mm]))


# ── 8. Otros errores ──────────────────────────────────────────────────────
def otros_errores():
    add(h1('otros', '18. Otros errores comunes', toc))
    add(h2('f-labs', 'Laboratorios', toc))
    add(img('80-err-labs-01-no-parece', '«No parece un reporte de SOME»: copiaste de más o de menos.', max_h=80 * mm))
    add([Anchor('f-portal')])
    add(table([
        ['Mensaje', 'Qué hacer'],
        ['Pega el texto del reporte primero', 'El cuadro está vacío: copia de SOME y pega.'],
        ['No parece un reporte de SOME', 'Copia desde «Expediente:» hasta el final del reporte.'],
        ['No se detectaron reportes SOME / No se encontraron resultados', 'El reporte no trae valores (ej. solo encabezado). Vuelve a copiar el reporte completo.'],
        ['Aviso de expedientes mezclados', 'Pegaste varios pacientes sin separador: usa «Separador de paciente» entre ellos.'],
        ['Resultado ya registrado en historial', 'Ese reporte ya estaba; no se duplica. No es error.'],
        ['Falta la dirección del portal de laboratorio', 'Ajustes → Laboratorio → pega la dirección del portal.'],
        ['No se pudo conectar al repositorio de laboratorio (revisa red hospital)', 'El portal solo funciona en la red del hospital: conéctate a ella o a la VPN.'],
        ['Ya hay una actualización en curso', 'Mira el avance en la barra lateral; espera o toca Detener.'],
        ['No se pudo cargar Laboratorio', 'Reintenta; si sigue, cierra y abre R+.'],
    ], [62 * mm, CONTENT_W - 62 * mm]))
    add(img('72-ajustes-02-laboratorio', 'Ajustes → Laboratorio: dirección del portal (se guarda solo en esta computadora).', max_h=80 * mm))
    add(h2('f-manejo', 'Manejo / receta', toc))
    add(table([
        ['Mensaje', 'Qué hacer'],
        ['Selecciona un paciente primero', 'Abre un paciente antes de importar.'],
        ['No parece el bloque de SOME', 'Copia desde «Fecha/hora» con tabuladores (medicamentos, dietas…), sin texto extra.'],
        ['No se encontraron filas MEDICAMENTOS, DIETAS…', 'Copiaste otra sección de SOME; copia la lista de indicaciones.'],
        ['No se pudo procesar la receta', 'Reinicia R+ y vuelve a pegar desde SOME.'],
        ['Falta destino (grupo en la lista)', 'R+ no reconoció el fármaco: elige su destino SOAP con «Elegir destino…».'],
    ], [62 * mm, CONTENT_W - 62 * mm]))
    add(h2('f-docs', 'Documentos y censo', toc))
    add(table([
        ['Mensaje', 'Qué hacer'],
        ['Selecciona una carpeta para guardar…', 'Ajustes → Documentos → Carpeta de salida → Cambiar…'],
        ['No se guardó el documento: no se eligió carpeta', 'Igual que arriba.'],
        ['Sin conexión con el servidor local (banner rojo)', 'Cierra R+ por completo y ábrelo de nuevo. Si sigue, escríbeme.'],
        ['Sin pacientes para el censo', 'No hay pacientes activos en el filtro; revisa archivados o pancenso.'],
    ], [62 * mm, CONTENT_W - 62 * mm]))
    add(img('72-ajustes-03-documentos', 'Ajustes → Documentos: carpeta de salida, formato de salida rápida y opciones del censo PDF.', max_h=80 * mm))
    errores_ios(add, toc)
    add(h2('f-app', 'La app de escritorio no abre, se ve rara o va lenta', toc))
    add(bullets([
        '<b>«Actualización requerida»</b>: actualiza (ver ' + link('actualizar', 'Actualizaciones') + ').',
        '<b>Se cierra al abrir dos veces seguidas</b>: R+ vuelve sola a la versión anterior que funcionaba. Si no, Ajustes → Aplicación → Restaurar versión estable, y avísame.',
        '<b>Va lenta</b>: Ajustes → Apariencia → Rendimiento: prueba apagar/encender «Aceleración por hardware» (pide reiniciar).',
        '<b>Letras chicas</b>: Ajustes → Apariencia → Tamaño de texto.',
        '<b>Pantalla bloqueada con PIN</b>: es el bloqueo por inactividad (Ajustes → Seguridad). El PIN es tuyo y distinto a la contraseña de Nube.',
    ]))


# ── 9. Respaldos ──────────────────────────────────────────────────────────
def respaldos():
    add(h1('respaldos', '19. Respaldos y tus datos', toc))
    add(bullets([
        'Tus datos viven en tu computadora. Nube es la copia compartida de la sala del mes, <b>no</b> un respaldo eterno.',
        'Activa el <b>Auto-respaldo</b> (Diario) en <b>Ajustes → Respaldos</b>. Toca «Respaldar ahora» antes de actualizar o cambiar de computadora.',
        'Exporta un paciente, varios, o todo. Importar una copia completa reemplaza tu estado (R+ hace una copia automática antes).',
        '«Deshacer última operación» revierte la última importación o borrado masivo.',
        '<b>Zona de peligro → Borrar…</b> elimina R+ de esta computadora: haz respaldo antes («Ir a Respaldos primero»).',
        '<b>Datos para análisis</b> (Exportar) saca un Excel con una hoja por tipo de dato. <b>Herramientas</b> tiene: duplicados de labs, recuperar censo, bitácora, paquete sync y catálogo.',
    ]))
    add(img('72-ajustes-01-respaldos', 'Ajustes → Respaldos.', max_h=110 * mm))
    add(box('Las copias JSON y .db <b>no van cifradas</b>: guárdalas solo en medios seguros (no en USB compartidas ni correo).', 'warn'))


# ── 10. FAQ ───────────────────────────────────────────────────────────────
def faq():
    add(h1('faq', '20. Preguntas frecuentes', toc))
    qa = [
        ('¿Pierdo algo si se va el internet?', 'No. Todo se guarda en tu computadora y se envía al volver la red. Ver ' + link('en-espera', 'Cambios en espera') + '.'),
        ('¿Por qué mi compañero no ve lo que acabo de escribir?', 'Revisa que tu ícono de Nube esté verde y que estén en la misma sala/mes. Ver ' + link('no-veo', 'No veo los pacientes de mi compañero') + '.'),
        ('¿Qué pasa el día 1 del mes?', 'La sala Nube cambia a la del mes nuevo. Ver ' + link('mes', 'El cambio de mes') + '.'),
        ('Un pendiente o estudio «apareció solo»', 'Vino de la receta de SOME (ESTUDIOS / PROCEDIMIENTO se vuelven pendientes).'),
        ('¿Puedo usar R+ en dos computadoras?', 'Sí, con la misma cuenta Nube. Evita editar al mismo paciente en ambas a la vez: gana el último guardado.'),
        ('¿Puedo borrar a cualquier paciente?', 'Solo los de tu equipo (R4/Admin pueden todos). Un borrado se sincroniza a todos; usa «Archivar» si solo quieres ocultarlo.'),
        ('Perdí mi código de recuperación', 'Si aún tienes sesión: Nube → Opciones → Cuenta → «Código de recuperación» genera uno nuevo. Si no tienes sesión ni código, escríbeme.'),
        ('¿El iPad puede generar Word?', 'La app R+ iOS exporta el listado de problemas en .docx, y la nota e indicaciones en PDF. R+ Móvil (web) no genera Word. Ver ' + link('ios-notas', 'Notas y documentos') + '.'),
        ('Me salí de la sala por error', f'Pide el código a un compañero y úsalo en «Unirse con código». Ver {link("codigo", "Me salí de la sala")}.'),
        ('¿Es seguro?', 'El contenido clínico va cifrado en Nube. Activa bloqueo con PIN (Ajustes → Seguridad) y no uses «Recuérdame» en computadoras compartidas.'),
        ('¿Cómo cambio de sala al rotar?', 'Mi perfil → Sala de guardia → toca tu nueva sala. Luego Mi rotación → únete al equipo de esa sala.'),
    ]
    for q, a in qa:
        add([KeepTogether([P(f'<b>{q}</b>', 'h3'), P(a)])])
    add(img('70-perfil-01', 'Mi perfil: sala de guardia, equipo, cuenta, modo de trabajo y firma en documentos.', max_h=105 * mm))


# ── 11. Reportar ──────────────────────────────────────────────────────────
def reportar():
    add(h1('reportar', '21. Cómo reportarme un problema', toc))
    add([P('La forma más rápida: abre el asistente ' + '<a href="' + ASISTENTE_URL + '" color="#0f766e"><u>R+ · Soporte</u></a>' + ', describe el problema y toca «Avisar al desarrollador». '
           'El reporte me llega ordenado, con el informe de Diagnóstico.')])
    add([P('Si no puedes usar el asistente y después de ' + link('antes', 'la revisión de 2 minutos') + ' sigue fallando, mándame en <b>un solo mensaje</b>:')])
    add(bullets([
        '<b>Qué intentabas hacer</b> y qué pasó (el texto exacto del mensaje de error).',
        '<b>Captura de pantalla</b> del error y, si es de Nube, del <b>Diagnóstico Nube</b>.',
        'Si es de Nube: toca <b>Copiar informe</b> en Diagnóstico y pégalo en el mensaje (no incluye contraseñas).',
        'Tu <b>versión</b> (Ajustes → Aplicación, ej. «R+ 8.6.2») y si es Mac o Windows.',
        'Tu <b>@usuario</b>, tu <b>sala</b> y la <b>hora</b> aproximada en que pasó.',
        'Si afecta a varios: ¿a todos los de la sala o solo a ti?',
    ]))
    add(img('93-err-503-02-copiar-informe', '«Copiar informe» en Diagnóstico Nube.', max_h=90 * mm))
    add(box('Nunca mandes tu contraseña ni tu código de recuperación. Tampoco mandes nombres completos de pacientes por mensajería: '
            'usa cama o iniciales.', 'warn', 'Privacidad'))


def mes():
    seccion_mes(add, toc)


def lista(): seccion_lista(add, toc)
def expediente(): seccion_expediente(add, toc)
def interconsulta(): seccion_ic(add, toc)
def lab_fondo(): seccion_lab(add, toc)
def manejo_fondo(): seccion_manejo(add, toc)
def agenda(): seccion_agenda(add, toc)
def ajustes(): seccion_ajustes(add, toc)
def ayuda(): seccion_ayuda(add, toc)
def tips(): seccion_tips(add, toc)
def ios(): seccion_ios(add, toc)


# Order of the chapters in the PDF (and in the assistant's kb.json).
SECCIONES = [antes, instalar, primer_uso, pantalla, lista, diario, expediente, interconsulta, lab_fondo, manejo_fondo, agenda,
             ajustes, ayuda, tips, ios, nube, fallas_nube, mes, otros_errores, respaldos, faq, reportar]

# Chapter groups for the support page's guide list (kb.json «categorias»; key = first-level section key).
CATEGORIAS = [
    ('Aprender a usar R+', ['instalar', 'primer-uso', 'pantalla', 'lista', 'diario', 'expediente', 'ic', 'lab-fondo', 'manejo-fondo',
                            'agenda', 'ajustes', 'ayuda', 'tips', 'ios']),
    ('Nube y sincronización', ['nube', 'fallas-nube', 'mes']),
    ('Si algo falla', ['antes', 'otros', 'respaldos', 'faq', 'reportar']),
]


def build():
    portada()
    cut = len(story)
    for fn in SECCIONES:
        fn()
    full = story[:cut] + indice(toc) + story[cut:]
    doc = Doc(OUT, f'R+ {VERSION} · Guía y FAQ')
    doc.build(full)
    print('PDF:', OUT)
    if MISSING:
        print('Faltan imágenes:', ', '.join(MISSING))


if __name__ == '__main__':
    build()
