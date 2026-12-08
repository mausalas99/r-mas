"""Sections: how to use the whole app (patient list, expediente, Interconsulta, labs and
manejo in depth, agenda, ajustes, in-app help) and «Tips y trucos». Screenshots come from
docs/faq/capturas/uso.mjs. Every label here was checked against the app source (v8.6.2)."""
from pdfkit import *  # noqa: F401,F403
from pdfkit import h2 as _h2


def h2(key, title, toc):
    # These sections open with a screenshot; keep the heading off the bottom of a page.
    out = _h2(key, title, toc)
    return [CondPageBreak(115 * mm)] + out[1:]


# ── 5. Lista de pacientes ───────────────────────────────────────────────────
def seccion_lista(add, toc):
    add(h1('lista', '5. La lista de pacientes', toc))
    add([P('En modo <b>Sala</b> tus pacientes están en la barra de la izquierda (o en tarjetas, si prefieres). '
           'Desde aquí abres, buscas, filtras, fijas y archivas pacientes.')])
    add(h2('lista-barra', 'Barra lateral y tarjetas', toc))
    add(img('22-lista-01-barra', '(1) Buscar por nombre, registro o cuarto; (2) filtros; (3) ver como tarjetas; '
            '(4) seleccionar varios; (5) ocultar la barra para tener más espacio.', max_h=100 * mm))
    add(bullets([
        '<b>Tarjetas</b> (3) muestra una tarjeta por cama con diagnósticos e interconsultas; ahí mismo tienes «Actualizar labs», «+ Agregar» '
        'y el botón <b>Archivados</b>. Para volver a la lista toca <b>Barra lateral</b>. Ver ' + link('camas', 'Inicio de la sala') + '.',
        '<b>↑ / ↓</b> pasan al paciente anterior o siguiente sin tocar el mouse (no funcionan mientras escribes en un campo).',
        'Un paciente sin cuarto, cama o servicio queda <b>incompleto</b>: ábrelo y llena «Completar ingreso».',
    ]))
    add(h2('lista-fijar', 'Fijar, archivar y eliminar', toc))
    add(steps([
        ('Pasa el mouse por la <b>esquina derecha</b> de un paciente: aparecen <b>Fijar</b> (1), <b>Archivar</b> (el ícono de caja, junto a Fijar) y <b>Eliminar</b> (3).', '22-lista-02-fijar'),
        ('Un paciente fijado sube a la sección <b>Fijados</b>. Úsalo para los que vas a presentar o vigilar; los atajos de «copiar del equipo» '
         'usan solo los fijados (ver ' + link('tips', 'Tips y trucos') + ').', '22-lista-03-fijado'),
    ]))
    add(box([
        '<b>Archivar</b> oculta al paciente de la lista sin borrarlo (por ejemplo, un alta). Puedes restaurarlo desde <b>Archivados</b> en la vista de tarjetas.',
        '<b>Eliminar</b> lo borra de verdad y, con Nube, de todo el equipo. Si dudas, archiva.',
    ], 'warn'))
    add(h2('lista-filtros', 'Filtros y selección de varios', toc))
    add(img('22-lista-04-filtros', 'Filtros de pacientes: sala, equipo y servicio. Por defecto R+ filtra por tu equipo; el punto verde en el ícono indica que hay un filtro puesto.', max_h=85 * mm))
    add([P('Si «falta» un paciente, revisa primero los filtros: solo ocultan, no borran. Ver también '
           + link('no-veo', '«No veo los pacientes de mi compañero»') + '.')])
    add(img('22-lista-05-varios', 'Seleccionar varios (4 en la primera imagen): marca pacientes y toca Eliminar (1) o Cancelar (2).', max_h=95 * mm))

    add(h2('datos', 'Datos del paciente (⌘D): diagnósticos, cama e ingreso', toc))
    add([P('Diagnósticos, antibióticos y medicamentos del <b>censo</b> se capturan aquí. Lo que escribas sale en el censo PDF, '
           'en el Resumen y en la nota.')])
    add(steps([
        ('Con el paciente abierto, toca el ícono de <b>Datos del paciente</b> en la barra superior (o ⌘D).', '23-datos-01-abrir'),
        ('En <b>Censo</b>: <b>+ Agregar</b> (2) un diagnóstico; en Antibióticos y Medicamentos, <b>Tomar de lista</b> (3) los copia de Manejo. '
         'Arriba a la derecha eliges el <b>Equipo</b> del paciente.', '23-datos-02-censo'),
        ('En <b>Cama e ingreso</b> (4) corriges cuarto, cama, sala, servicio y área, y las fechas de ingreso. '
         '<b>Identidad</b> guarda nombre, registro, edad, sexo, peso y talla.', '23-datos-03-cama'),
    ]))
    add(box('El <b>Equipo</b> del paciente decide a qué sala Nube viaja. Si un compañero no lo ve, revisa que esté en un equipo de tu sala.', 'info'))

    add(h2('pegar-donde-sea', 'Pegar en cualquier parte y ⌘K', toc))
    add(bullets([
        '<b>Pega (⌘V) un reporte de SOME sin tener ningún campo seleccionado</b>: R+ lo manda al paciente correcto por su registro. '
        'Si el registro no está en tu censo, te ofrece agregarlo.',
        'Si pegas solo un <b>número de registro</b> que ya está en tu censo, R+ abre a ese paciente.',
        'En ⌘K, la acción <b>Procesar SOME</b> lee lo que copiaste y hace lo mismo.',
    ]))
    add(img('24-pegar-01-cmdk', '⌘K (Ctrl+K) → escribe «procesar» → Enter: procesa lo que tengas copiado.', max_h=70 * mm))
    add(box('Un reporte con <b>dos registros distintos</b> no se guarda: R+ te avisa. Pega cada paciente por separado o usa «Separador de paciente» '
            '(ver ' + link('lab-externos', 'Labs externos y separador') + ').', 'info'))


# ── 7. Expediente en modo Sala ──────────────────────────────────────────────
def seccion_expediente(add, toc):
    add(h1('expediente', '7. El expediente en modo Sala', toc))
    add([P('En modo Sala, <b>Paciente</b> (⌘1) tiene: <b>Resumen</b> · Clínico (<b>Estado actual</b>, <b>Eventualidades</b>, <b>Medicamentos</b>) · '
           'Salida (<b>Listado</b>, <b>VPO</b>) · <b>Pendientes</b>. Repite ⌘1 para saltar entre Resumen, Clínico y Salida. '
           'Estado actual y Pendientes están en ' + link('diario', 'Uso diario') + '.')])

    add(h2('eventualidades', 'Eventualidades: la bitácora del paciente', toc))
    add(steps([
        ('En <b>Eventualidades</b> escribe lo que pasó (1). La fecha es hoy; cámbiala si registras algo de otro día. Toca <b>Agregar</b> (2).', '26-ev-01-escribir'),
        ('Las eventualidades quedan en orden cronológico, agrupadas por día.', '26-ev-02-lista'),
    ]))
    add([P('Atajo: en Estado actual, ⌘E vuelve a llevarte a Eventualidades.', 'small')])

    add(h2('med-admin', 'Medicamentos: administración del día', toc))
    add(steps([
        ('<b>Medicamentos</b> muestra una cuadrícula con los fármacos de horario fijo de Manejo. Cada toma nace como <b>dada</b>; '
         'toca la celda (1) solo si <b>no</b> se dio: se pone en rojo «No dado».', '27-adm-01-cuadricula'),
        ('Los <b>PRN</b> no aparecen en la cuadrícula. Toca <b>PRN</b> (2), elige la hora y <b>Registrar</b> (3) por cada dosis. '
         'Cada registro queda como etiqueta que puedes quitar con ×.', '27-adm-02-prn'),
    ]))
    add([P('La × junto a un fármaco lo oculta solo de esta vista. La cuadrícula se reinicia cada día.', 'small')])

    add(h2('listado-problemas', 'Listado de problemas', toc))
    add(steps([
        ('En <b>Listado</b> toca <b>+ Agregar problema activo</b> (1) (o inactivo). A la derecha llenas fecha, hora y médicos; '
         '«Pre-llena desde Mi Perfil» usa tu firma guardada.', '28-listado-01'),
        ('Toca <b>Generar Listado</b> para el Word, o <b>Salida rápida</b> para el formato elegido en Ajustes → Documentos. '
         'Ver ' + link('documentos', 'Documentos (.docx)') + '.', None),
    ]))

    add(h2('vpo', 'VPO: valoración preoperatoria', toc))
    add(img('29-vpo-01', 'VPO: escalas de riesgo por función, cardiaco y pulmonar/trombosis. Arriba: EKG, Rx de tórax, Diagnósticos, Fármacos y Otras escalas. '
            '«Copiar valoración completa» (1) copia el texto para la nota.', max_h=95 * mm))
    add(box('Las escalas usan fórmulas publicadas. <b>Revisa los datos antes de copiar</b>: la app calcula con lo que le das.', 'warn'))

    add(h2('ea-extra', 'Estado actual: más allá del registro', toc))
    add(img('46-ea-04-acciones', 'Ver gráficas (1) de los signos (necesita al menos 2 mediciones). Cuando llegan medicamentos propuestos desde Manejo, en Medicamentos aparece «Aceptar todas» para confirmarlos de golpe.', max_h=100 * mm))
    add(bullets([
        'Neurológico, focalización, soporte respiratorio y nutrición se marcan con un toque; el texto se arma solo.',
        '«Capturar en Datos del paciente» guarda el peso para los cálculos (kcal/kg).',
        'Al <b>copiar</b> el texto (botón flotante abajo a la derecha o ⌘C sin texto seleccionado), los encabezados pegan en negritas reales en Word o Docs.',
    ]))


# ── 8. Interconsulta ────────────────────────────────────────────────────────
def seccion_ic(add, toc):
    add(h1('ic', '8. Modo Interconsulta: tablero, nota e indicaciones', toc))
    add([P('Cambia con el botón de modo (Sala · IC · Guardia) o con <b>⌘I</b>. En IC, Paciente abre el <b>tablero de interconsultas</b> '
           'en vez de la lista, y el expediente trae <b>Nota</b> e <b>Indic.</b> (indicaciones) en Word.')])
    add(h2('ic-tablero', 'Tablero de interconsultas', toc))
    add(img('32-ic-01-tablero', '(1) Modo IC. Los pacientes nuevos llegan a «Por asignar»; (2) «Asignar» los manda a Guardia, Activo 1, Activo 2 o Post-guardia.', max_h=100 * mm))
    add(table([
        ['Tecla', 'En el tablero'],
        ['J / K', 'Bajar / subir al siguiente paciente'],
        ['1 – 4', 'Asignar al equipo (Guardia, Activo 1, Activo 2, Post-guardia)'],
        ['0', 'Quitar el equipo'],
        ['R', 'Marcar como respondida'],
        ['A', 'Archivar'],
        ['↵ (Enter)', 'Abrir al paciente; ← Tablero o Esc para volver'],
    ], [30 * mm, CONTENT_W - 30 * mm]))
    add(h2('ic-nota', 'Nota de evolución', toc))
    add(steps([
        ('Abre al paciente → <b>Nota</b>. R+ llena <b>Estudios auxiliares</b> con los labs. <b>Traer de estado actual</b> (1) llena Evolución y Signos vitales; '
         '<b>Desde censo</b> (2) copia los diagnósticos. Toca <b>Generar nota</b> (3).', '32-ic-02-nota'),
        ('El .docx se guarda en tu carpeta de salida. Cada vez que generas, R+ guarda una copia en <b>Anteriores</b>.', None),
    ]))
    add(h2('ic-indica', 'Indicaciones', toc))
    add(steps([
        ('En <b>Indic.</b> llena Dieta, Cuidados, Estudios, Medicamentos, Interconsultas y Otros. <b>Predeterminados…</b> (1) abre tus formatos en blanco; '
         'si tienes plantillas guardadas, aparece un menú para aplicarlas. <b>Generar Indicaciones</b> (2) crea el Word.', '32-ic-03-indicaciones'),
    ]))
    add(box('Las plantillas y formatos se editan en <b>Ajustes → Plantillas</b> (ver ' + link('ajustes-plantillas', 'Plantillas') + ').', 'tip', 'Ahorra tiempo'))


# ── 9. Laboratorio a fondo ──────────────────────────────────────────────────
def seccion_lab(add, toc):
    add(h1('lab-fondo', '9. Laboratorio a fondo', toc))
    add([P('Lo básico (pegar de SOME y Actualizar labs) está en ' + link('labs', 'Laboratorios: pegar de SOME') + '. Aquí, el resto: '
           'días, diagramas, copiar, labs externos, tendencias y cultivos. Repite ⌘2 para pasar por Labs → Tendencias → Cultivos.')])
    add(h2('lab-dias', 'Moverte entre días y buscar un estudio', toc))
    add(img('34-lab-01-dias', '(1) Día anterior y (2) siguiente. (3) Buscar estudio: escribe «PCT» o «Cr» y Enter para saltar al día anterior que lo tenga.', max_h=95 * mm))
    add(img('34-lab-02-menu', 'Menú ⋯ de Laboratorio: Pegar SOME, Diagramas, Tablas del reporte, Copiar varios días…, opciones de vista y borrar un día.', max_h=95 * mm))
    add(table([
        ['Opción', 'Para qué sirve'],
        ['Diagramas', 'BH, electrolitos/QS y función hepática en diagrama; cada uno con su botón Copiar.'],
        ['Tablas del reporte', 'El reporte de SOME por sección, con «Solo alterados», Copiar TSV y Copiar PNG.'],
        ['Copiar varios días…', 'Marca días (Últimos 3, Últimos 7, Todos) y copia el bloque de estudios de todos juntos.'],
        ['BH extendida', 'Muestra la línea completa de la biometría.'],
        ['Copiar cálculos', 'Apagado (por defecto), lo que copias no lleva eTFG, cCa, BUN/CR ni brecha aniónica. Enciéndelo si los quieres en la nota.'],
        ['Eliminar este día / todos', 'Borra estudios del historial. Solo si pegaste algo por error.'],
    ], [42 * mm, CONTENT_W - 42 * mm]))
    add(img('34-lab-03-diagramas', 'Diagramas del día, listos para copiar.', max_h=80 * mm))
    add(img('34-lab-04-tablas', 'Tablas del reporte: por sección, con Copiar TSV / PNG.', max_h=95 * mm))
    add(img('34-lab-05-copiar-dias', 'Copiar varios días: marca los días, revisa la vista previa y «Copiar al portapapeles».', max_h=95 * mm))

    add(h2('lab-externos', 'Labs externos y separador de paciente', toc))
    add(steps([
        ('En <b>Pegar SOME</b> tienes <b>Labs externos</b> (1) para capturar a mano un estudio de otro laboratorio, y <b>Separador de paciente</b> (2) '
         'para pegar varios pacientes a la vez sin mezclarlos. También puedes soltar un PDF del reporte en el cuadro.', '35-ext-01-pegar'),
        ('En Labs externos elige el <b>tipo de estudio</b> (3), la fecha y hora, llena las celdas y <b>Guardar</b> (4). Queda en el historial como cualquier otro día.', '35-ext-02-manual'),
    ]))

    add(h2('tendencias', 'Tendencias y tablas dinámicas', toc))
    add(steps([
        ('En <b>Tendencias</b>: busca un analito (1), filtra solo los <b>Fuera de rango</b> (2) o arma <b>Tablas dinámicas</b> (3) con los analitos que elijas.', '36-tend-01-lista'),
        ('Toca un analito para ver su gráfica con el rango normal. <b>Copiar valores</b> (4) copia la serie; <b>Agregar a tabla dinámica</b> (5) lo suma a tu tabla. '
         'También puedes agregar un evento ese día u ocultar el analito.', '36-tend-02-detalle'),
    ]))
    add(h2('cultivos', 'Cultivos', toc))
    add(img('37-cult-01', 'Cultivos: un renglón por sitio, con microorganismo, marcadores (BLEE, Carb-R) y antibiograma R / I / S. '
            '«Actualizar» (1) busca en el portal un antibiograma que aún no llega.', max_h=100 * mm))
    add(bullets([
        'Los cultivos llegan solos al pegar el reporte de SOME que los trae (urocultivo, hemocultivo, Gram, catéter…).',
        'Si la interpretación del laboratorio no coincide con CLSI, R+ lo marca «no coincide con CLSI» y explica por qué.',
        'Marca <b>Visto</b> cuando ya lo revisaste; «Marcar todo como visto» limpia los «Nuevo».',
    ]))


# ── 10. Manejo a fondo ──────────────────────────────────────────────────────
def seccion_manejo(add, toc):
    add(h1('manejo-fondo', '10. Manejo a fondo: egreso y perfil histórico', toc))
    add([P('Importar la receta está en ' + link('manejo', 'Medicamentos (Manejo)') + '. Manejo tiene dos vistas: <b>Manejo actual</b> y '
           '<b>Perfil histórico</b>; repite ⌘3 para cambiar entre ellas.')])
    add(h2('egreso', 'Texto de egreso', toc))
    add(img('42-egreso-01', 'Egreso: el texto para la receta de alta. Arriba eliges «Completa» o «Nombre + Día» (también ⌘⇧3). Copiar lo manda al portapapeles.', max_h=100 * mm))
    add(bullets([
        'En la lista de Manejo actual, la marca de <b>excluir</b> saca un fármaco de Estado actual y del egreso; <b>Nota</b> decide si va a la nota.',
        '<b>Añadir a Tratamiento</b> pasa los medicamentos al tratamiento de la nota.',
    ]))
    add(h2('perfil-hist', 'Perfil histórico', toc))
    add(steps([
        ('<b>Perfil histórico</b> muestra cada fármaco con su grupo, días efectivos, frecuencia y vía, mes por mes. '
         '<b>Importar mes SOME</b> (1) pega el calendario de un mes completo; <b>Vista SOME</b> (2) lo abre en pantalla completa.', '43-perfil-01'),
    ]))
    add(box('Los días de antibiótico salen de aquí: si SOME trae un día distinto al de R+, te pide confirmarlo al importar '
            '(ver ' + link('manejo', 'Manejo') + ').', 'info'))


# ── 11. Agenda ──────────────────────────────────────────────────────────────
def seccion_agenda(add, toc):
    add(h1('agenda', '11. Agenda de procedimientos', toc))
    add(steps([
        ('Ve a <b>Agenda</b> (⌘4). Ves la semana; ← y → (o ⌘[ y ⌘]) cambian de semana. Toca <b>+ Procedimiento</b> (1).', '48-agenda-01'),
        ('Elige paciente, escribe el procedimiento y el lugar, la fecha y hora, y si ya hay material o anestesia. <b>Guardar</b> (4).', '48-agenda-02-nuevo'),
        ('El procedimiento aparece en su día y hora. Tócalo para editarlo.', '48-agenda-03-agendado'),
    ]))
    add([P('Con Nube, la agenda se comparte con tu equipo.', 'small')])


# ── 12. Perfil y Ajustes ────────────────────────────────────────────────────
def seccion_ajustes(add, toc):
    add(h1('ajustes', '12. Mi perfil y Ajustes', toc))
    add([P('<b>Mi perfil</b> (⌘⇧P) guarda tu sala de guardia, tu equipo, tu cuenta y tu firma en documentos (ver la imagen en '
           + link('faq', 'Preguntas frecuentes') + '). <b>Ajustes</b> (engrane o ⌘,) tiene todo lo demás.')])
    add(img('72-ajustes-00-buscar', 'Ajustes: los grupos a la izquierda (Tú, Datos, Equipo y app) y el buscador (1). «Nube y equipo ↗» abre el panel de Nube.', max_h=95 * mm))
    add(table([
        ['Panel', 'Qué hay ahí', 'Más'],
        ['Apariencia', 'Tema claro u oscuro, tamaño de texto, alto contraste, animaciones, aceleración por hardware, pistas en pantalla.', link('ajustes-apariencia', 'Abajo')],
        ['Respaldos', 'Respaldar ahora, exportar e importar, auto-respaldo, deshacer última operación.', link('respaldos', 'Respaldos')],
        ['Laboratorio', 'Dirección del portal de laboratorio (solo en esta computadora).', link('f-labs', 'Errores de labs')],
        ['Documentos', 'Carpeta de salida, formato de Salida rápida, opciones del censo PDF.', link('documentos', 'Documentos')],
        ['Plantillas', 'Plantillas de indicaciones y formatos en blanco de nota e indicaciones.', link('ajustes-plantillas', 'Abajo')],
        ['Seguridad', 'Bloqueo con PIN, revisar la bitácora, carpeta de datos.', link('ajustes-seguridad', 'Abajo')],
        ['Aplicación', 'Versión, buscar actualizaciones, restaurar versión estable.', link('actualizar', 'Actualizaciones')],
        ['Zona de peligro', 'Borrar los datos de R+ de esta computadora.', link('ajustes-peligro', 'Abajo')],
    ], [32 * mm, CONTENT_W - 62 * mm, 30 * mm]))
    add(h2('ajustes-apariencia', 'Apariencia', toc))
    add(img('72-ajustes-05-apariencia', 'Apariencia. El ícono de sol en la barra superior cambia claro/oscuro en un toque.', max_h=90 * mm))
    add(h2('ajustes-plantillas', 'Plantillas y formatos', toc))
    add(img('72-ajustes-06-plantillas', 'Plantillas de indicaciones (Administrar…), Formatos de nota y de indicaciones (Editar…). Los formatos solo llenan secciones vacías.', max_h=90 * mm))
    add(h2('ajustes-seguridad', 'Seguridad: bloqueo con PIN', toc))
    add(steps([
        ('En <b>Seguridad</b> toca <b>Cambiar PIN…</b> y elige un PIN. Luego, en <b>Bloquear tras</b>, elige 5, 10 o 30 minutos. '
         '<b>Bloquear ahora</b> bloquea al momento (útil si te levantas de una computadora compartida).', '72-ajustes-07-seguridad'),
    ]))
    add(box('El PIN se guarda solo en esta computadora y es distinto a tu contraseña de Nube.', 'info'))
    add(h2('ajustes-peligro', 'Zona de peligro', toc))
    add(img('72-ajustes-08-peligro', '«Borrar…» quita pacientes, notas, labs y ajustes de esta computadora (Nube no cambia). Antes, «Ir a Respaldos primero».', max_h=80 * mm))
    add(h2('internos', 'Equipo, internos y R+ Móvil', toc))
    add(bullets([
        '<b>Equipo</b>: Nube → Opciones → Equipo (integrantes, invitar, «Tengo un código»). Ver ' + link('equipo', 'Unirte o crear tu equipo') + '.',
        '<b>QR internos</b> (solo R4 y admin): Nube → Opciones → <b>QR internos</b> → <b>Mostrar QR</b>. Los internos lo escanean para ver la sala y cargar signos vitales '
        'desde el celular. También puedes copiar el enlace o descargar el PNG; <b>Rotar token</b> genera un QR nuevo (úsalo si el QR se compartió de más). Cambia cada mes '
        '(ver ' + link('mes', 'cambio de mes') + ').',
        '<b>iPhone y iPad</b>: app ' + link('ios', 'R+ iOS') + ', o ' + link('movil', 'R+ Móvil (web)') + ' en Safari.',
    ]))


# ── 13. Ayuda dentro de R+ ──────────────────────────────────────────────────
def seccion_ayuda(add, toc):
    add(h1('ayuda', '13. Ayuda y tutoriales dentro de R+', toc))
    add(steps([
        ('Abre Ajustes: arriba están <b>Tutoriales</b> (1) y <b>Centro de ayuda · atajos y tours</b> (2).', '74-ayuda-00-enlaces'),
        ('<b>Aprender R+</b>: módulos cortos (2–5 min) con un paciente de prueba; no tocan tus datos. Empieza por «Ruta rápida».', '74-ayuda-01-aprender'),
        ('<b>Centro de ayuda</b>: artículos con buscador (1), los tutoriales de Sala e Interconsulta, «Ver pistas de nuevo» y los módulos por tema. '
         'También se abre desde la hoja de atajos (⌘/) → «Centro de ayuda completo».', '74-ayuda-02-centro'),
    ]))
    add(bullets([
        '<b>Pistas en pantalla</b>: globos junto a los botones. Se encienden o apagan en Ajustes → Apariencia.',
        '<b>Novedades</b>: después de actualizar, R+ muestra qué cambió (una sola vez por versión).',
        'Si cambias mucho de pestaña con el mouse, R+ te sugiere el atajo; deja de hacerlo cuando empiezas a usarlos.',
    ]))


# ── 14. Tips y trucos ───────────────────────────────────────────────────────
def seccion_tips(add, toc):
    add(h1('tips', '14. Tips y trucos', toc))
    add([P('Lo que hace a R+ rápido. En Windows usa <b>Ctrl</b> donde dice <b>⌘</b>. La lista completa de atajos está en ⌘/ y en '
           + link('atajos', 'Buscador y atajos') + '.')])
    add(h2('tips-atajos', 'Atajos que más tiempo ahorran', toc))
    add(table([
        ['Atajo', 'Qué hace'],
        ['⌘K', 'Ir a cualquier paciente, sección o acción: «Procesar SOME», «Actualizar labs», «Labs externos», «Nuevo pendiente», «Copiar labs SOAP», «Exportar nota», «Inicio de turno».'],
        ['⌘1 / ⌘2 / ⌘3 / ⌘4 (repetido)', 'Repetir el número recorre las sub-vistas: ⌘1 Resumen → Clínico → Salida; ⌘2 Labs → Tendencias → Cultivos; ⌘3 Manejo ↔ Perfil.'],
        ['⌘↩', 'Volver al Resumen desde donde estés, incluso con una ventana abierta.'],
        ['↑ / ↓', 'Paciente anterior / siguiente en la lista.'],
        ['⌘C (sin texto seleccionado)', 'Copia la página del paciente: los labs del día o el texto de Estado actual.'],
        ['⌘⇧C', 'Copia los labs de todos los pacientes <b>fijados</b>. En Cultivos, copia los cultivos de los fijados.'],
        ['⌘⇧S', 'Guarda el paciente activo.'],
        ['⌘G / ⌘I / ⌘S', 'Modo Guardia / Interconsulta / Sala.'],
        ['⌘[ / ⌘]', 'Semana anterior / siguiente en Agenda.'],
        ['⌘⇧3', 'En Manejo: texto de egreso Completo ↔ Nombre + Día.'],
        ['⌘, / ⌘⇧P', 'Ajustes / Mi perfil.'],
    ], [46 * mm, CONTENT_W - 46 * mm]))
    add(h2('tips-flujos', 'Flujos rápidos', toc))
    add(bullets([
        '<b>Pase de la mañana en 3 pasos</b>: «Actualizar labs» del equipo → ↓ para ir paciente por paciente en el Resumen → ⌘E para registrar signos.',
        '<b>Paciente nuevo sin escribir nada</b>: copia su reporte de SOME y pégalo con ⌘V sin campo seleccionado. R+ lo da de alta; solo llenas cuarto y cama.',
        '<b>Varios pacientes de una vez</b>: en Pegar SOME, pega varios reportes separados con «Separador de paciente»; R+ muestra una vista previa antes de guardar.',
        '<b>Labs para presentar</b>: fija a los pacientes que vas a presentar y usa ⌘⇧C.',
        '<b>Varios días a la nota</b>: menú ⋯ de Laboratorio → «Copiar varios días…» → «Últimos 3».',
        '<b>Buscar un estudio viejo</b>: en Labs escribe «PCT» en el buscador y Enter salta al último día que lo tiene.',
        '<b>Nota de IC en un minuto</b>: Estado actual → Nota → «Traer de estado actual» + «Desde censo» → Generar nota.',
        '<b>Receta de alta</b>: Manejo → Egreso → Copiar.',
        '<b>Entrega de guardia</b>: Guardia → «Labs 3 días» muestra la tabla de 3 días de todo el censo.',
    ]))
    add(h2('tips-poco-conocidas', 'Funciones poco conocidas', toc))
    add(bullets([
        '<b>Labs externos</b>: captura a mano estudios de otro laboratorio (⌘K → «Labs externos»).',
        '<b>Tablas dinámicas</b> en Tendencias: arma tu propia tabla de analitos y cópiala como imagen o texto.',
        '<b>Anteriores</b>: cada nota e indicaciones que generas guarda una copia; recupérala desde el botón «Anteriores».',
        '<b>Inicio de turno</b> (⌘K): resume tu censo y te deja elegir tus zonas del día.',
        '<b>Datos para análisis</b>: Ajustes → Respaldos → Exportar → «Datos para análisis» saca un Excel con una hoja por tipo de dato.',
        '<b>Copiar cálculos</b> (menú ⋯ de Laboratorio): por defecto el texto copiado no lleva eTFG, cCa, BUN/CR ni brecha aniónica.',
        '<b>Cultivos</b>: R+ compara la interpretación del laboratorio con CLSI y te avisa si no coinciden.',
        '<b>Modo oscuro</b> en un toque con el ícono de sol; <b>tamaño de texto</b> en Ajustes → Apariencia.',
    ]))
    add(h2('tips-ios', 'En el iPhone o iPad (app R+ iOS)', toc))
    add(bullets([
        '<b>Pase de signos</b>: chip «Faltan» en el censo → envía → «Siguiente: cama…» sin volver al censo.',
        '<b>Cambiar de cama</b>: desliza de lado o usa las flechas de arriba.',
        '<b>Copiar el último valor</b>: toca «= valor» bajo la casilla vacía.',
        '<b>Siri o botón de acción</b>: «Signos de la siguiente cama en R+».',
        '<b>Widgets</b>: «R+», «R+ Interconsultas» y «R+ Turno»; muestran camas, no nombres.',
        '<b>Antes de cerrar sesión</b>: revisa en «Tú» que «En cola» sea 0.',
    ]))
    add(h2('tips-errores', 'Cómo evitar errores comunes', toc))
    add(table([
        ['Error común', 'Cómo evitarlo'],
        ['Borrar a un paciente dado de alta', 'Archívalo. Eliminar lo borra para todo el equipo con Nube.'],
        ['Pegar el reporte de un paciente en otro', 'Pega con ⌘V sin campo seleccionado o con «Procesar SOME»: R+ usa el registro del reporte, no el paciente abierto.'],
        ['Mezclar dos pacientes en un solo pegado', 'Usa «Separador de paciente» entre reportes.'],
        ['«No aparece» un paciente', 'Revisa el filtro (punto verde en el ícono) y el equipo del paciente en Datos del paciente.'],
        ['Copiar el eTFG o la brecha sin querer', 'Deja apagado «Copiar cálculos».'],
        ['Editar la misma nota en dos computadoras', 'Gana el último guardado. Edita en una sola.'],
        ['Irte con cambios sin subir', 'Antes de irte, el ícono de Nube debe estar verde (' + link('nube-estados', 'cómo saberlo') + ').'],
        ['Computadora compartida abierta', 'Activa el bloqueo con PIN y usa «Bloquear ahora» (' + link('ajustes-seguridad', 'Seguridad') + ').'],
        ['Perder datos al cambiar de computadora', '«Respaldar ahora» antes (' + link('respaldos', 'Respaldos') + ').'],
    ], [58 * mm, CONTENT_W - 58 * mm]))
