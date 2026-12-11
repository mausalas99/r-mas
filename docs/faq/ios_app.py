"""Section: the native R+ iOS app (iPhone and iPad). Pictures come from
docs/faq/capturas/ios.py (simulator, demo mode)."""
from pdfkit import *  # noqa: F401,F403


def seccion_ios(add, toc):
    add(h1('ios', '15. R+ iOS (app para iPhone y iPad)', toc))
    add([P('R+ iOS es la app nativa que acompaña a R+ de escritorio: censo, signos, glucometrías, balance, labs, medicamentos, '
           'pendientes y notas en el iPhone o iPad. Lo que envías llega al escritorio por Nube. '
           'No la confundas con ' + link('movil', 'R+ Móvil (web)') + ', que se abre en Safari.')])
    add(table([
        ['', 'R+ iOS (app)', 'R+ Móvil (web)'],
        ['Cómo se abre', 'App instalada. Entras con tu cuenta de Nube.', 'Enlace o QR que copias en la computadora, en Safari.'],
        ['Qué hace', 'Consulta y captura; ver abajo.', 'Censo de tu equipo y labs (labs solo lectura, sin Word).'],
        ['Conviene cuando…', 'Es tu teléfono o iPad y capturas en el pase.', 'Solo quieres consultar censo y labs sin instalar nada.'],
    ], [42 * mm, (CONTENT_W - 42 * mm) / 2, (CONTENT_W - 42 * mm) / 2]))

    add(h2('ios-instalar', 'Instalar y actualizar', toc))
    add(bullets([
        'Necesitas <b>iOS o iPadOS 18</b> o más reciente.',
        'Se instala con <b>TestFlight</b>, la app gratuita de Apple: instala TestFlight desde App Store, abre el enlace de invitación '
        'que te mando y toca <b>Instalar</b>. La versión de esta guía es la 1.0.',
        '<b>Actualizar</b>: abre TestFlight y toca <b>Actualizar</b> junto a R+. Cada versión de prueba caduca a los 90 días.',
        'Si sale <b>«Actualiza R+ iOS para usar Nube.»</b>, tu versión es demasiado vieja para Nube. Actualízala en TestFlight. '
        'Lo que estaba en cola se conserva en el teléfono.',
    ]))

    add(h2('ios-entrar', 'Iniciar sesión y entrar a la sala del mes', toc))
    add(steps([
        ('Escribe tu <b>usuario</b> y <b>contraseña</b> de Nube (1) y toca <b>Entrar</b> (2). La sala del turno se abre sola. '
         '<b>Ver demo</b> (3) abre pacientes ficticios, sin red, para practicar.', '98-ios-01-login'),
        ('Si no tienes cuenta: <b>Crear cuenta</b> → nombre, usuario, contraseña y <b>Sala</b> → <b>Pedir acceso</b>. '
         'Aparece tu <b>código de recuperación</b>: guárdalo, no se vuelve a mostrar. Quedas en <b>Pendiente de aprobación</b> '
         'hasta que yo la apruebe en el escritorio; la pantalla se abre sola.', None),
    ]))
    add(bullets([
        'Hay <b>una sala por sala por mes</b> (hora de la Ciudad de México) y su código cambia cada mes. La app toma la sala activa al abrir, '
        'al volver a ella y al deslizar hacia abajo.',
        'En la pestaña <b>Tú</b>: <b>Código de invitación</b> y <b>Copiar</b>, <b>Cambiar de sala</b>, <b>Unirme con código</b> y <b>Código de recuperación</b>.',
        'La app <b>no</b> recupera contraseñas olvidadas: hazlo en el escritorio (' + link('sesion', 'cómo') + ').',
    ]))

    add(h2('ios-censo', 'Censo', toc))
    add(steps([
        ('Filtra con <b>Todos</b>, <b>Faltan</b> (camas sin envío de signos en este turno) o <b>Mi equipo</b> (1). '
         '<b>Ver todos</b> (2) quita el filtro. Toca una tarjeta (3) para abrir la cama. Abajo (4): <b>Censo</b>, <b>Equipo</b> y <b>Tú</b>.',
         '98-ios-02-censo'),
        ('En iPad el censo está en la barra lateral con <b>Censo / Turno / Equipo / Tú</b> (1). En «App completa» ves además '
         '<b>Actualizar labs</b> (2) y <b>Nuevo paciente</b> (3). Toca una cama (4).', '98-ios-20-ipad-censo'),
    ]))
    add(bullets([
        'El círculo punteado junto al nombre = falta el envío de este turno. Después dice <b>Enviado</b> con la hora, o <b>En cola</b>.',
        'Por defecto ves los pacientes de <b>tus equipos</b>. Desliza hacia abajo para actualizar.',
        'La pestaña <b>Equipo</b> («Mi equipo») permite unirte, salir, crear equipo y compartir su código. Necesita red.',
    ]))
    add(h2('ios-modos', 'Modo acompañante y App completa', toc))
    add([P('En <b>Tú → App → Modo</b> eliges. Por defecto: iPhone en <b>Modo acompañante</b>, iPad en <b>App completa</b>.')])
    add(table([
        ['Solo en «App completa»'],
        ['Pestaña <b>Turno</b> (Inicio de turno, Entrega, Censo en PDF, Pegar del SOME).'],
        ['Nuevo paciente, editar datos, archivar y eliminar.'],
        ['Actualizar labs, Tendencias y agregar labs.'],
        ['Notas, pendientes nuevos, receta y perfil de medicamentos.'],
    ], [CONTENT_W]))

    add(h2('ios-signos', 'Signos, glucometrías y balance', toc))
    add([P('Todo se captura en una sola pantalla por pasos: presión arterial, FC, FR, temperatura, saturación, '
           '<b>Glucometrías</b>, <b>Balance hídrico</b> y <b>Revisar</b>.')])
    add(steps([
        ('Confirma la cama arriba (1). Revisa el <b>turno</b> (2): desde las 08:00 es el de hoy, en curso; antes, el de ayer. '
         'Elige <b>Última hora</b> o <b>Por hora</b> (3; en un turno cerrado la primera opción se llama <b>Solo 24 h</b>). '
         'La cámara (4) es «Leer hoja». Escribe y toca <b>Siguiente</b> (5).', '98-ios-03-signos'),
        ('En iPad: pestañas de la cama (1), <b>Leer hoja</b> (2), turno y día (3) y las horas (4).', '98-ios-21-ipad-signos'),
        ('En <b>Revisar registro</b> comprueba todo y toca <b>Enviar a escritorio</b> (1).', '98-ios-22-ipad-revisar'),
        ('<b>Enviado</b>: el escritorio ya tiene la fila. <b>Siguiente: cama…</b> (1) te lleva a la que falta.', '98-ios-23-ipad-enviado'),
    ]))
    add(bullets([
        'El cursor avanza solo cuando el valor ya está completo. La temperatura lleva un decimal.',
        'Un botón <b>= valor</b> bajo una casilla vacía copia el último registro, una casilla a la vez.',
        'Fuera de lo posible (TAS 50–260, TAD 20–160, FC 20–250, FR 4–60, Temp 30–45, Sat 50–100, glucosa 20–600) la app '
        '<b>avisa, pero deja enviar</b>. Revisa antes.',
        'TA sin las dos cifras no se envía. El escritorio guarda hasta 4 tomas por signo.',
        'Glucometrías: 8, 16 y 24 h (en el turno en curso, solo horas que ya pasaron).',
        'Balance: T1, T2, T3 en <b>Subtotales</b> o <b>Por categoría</b>. Ultrafiltrado, drenaje y toracocentesis se agregan con <b>+ Otra fuente</b>.',
        '<b>Leer hoja</b>: foto de la hoja de enfermería. Los valores dudosos se marcan y no puedes enviar hasta confirmar o editar cada uno. '
        'La foto no se guarda. Revisa siempre contra el papel.',
    ]))

    add(h2('ios-labs', 'Labs', toc))
    add(steps([
        ('Segmentos <b>Labs / Tendencias / Cultivos</b> (1). <b>+ Agregar</b> (2): pegar texto, portal, PDF o lab externo. '
         '<b>Actualizar labs</b> (3) consulta el portal. Los chips (4) filtran. Toca una prueba para ver su gráfica.', '98-ios-24-ipad-labs'),
    ]))
    add(box('El portal de laboratorio se configura en <b>Tú → Portal de labs</b> y solo responde en una red que lo alcance '
            '(la del hospital). En la actualización por lote, un reporte de otro paciente queda en «Otro paciente, revisar» y no se guarda solo.', 'warn'))

    add(CondPageBreak(150 * mm))
    add(h2('ios-meds', 'Medicamentos', toc))
    add(steps([
        ('Cada dosis aparece como administrada; tócala para marcar que no. <b>PRN</b> (1) registra uno por razón necesaria. '
         'Lee la leyenda (2). En App completa, <b>Pegar del SOME</b> (3) reemplaza la receta.', '98-ios-26-ipad-meds'),
    ]))
    add(box('Las marcas de administrado <b>quedan solo en ese dispositivo</b>: no llegan al escritorio ni a otros teléfonos.', 'warn'))

    add(h2('ios-pendientes', 'Estado, pendientes y gráficas', toc))
    add(bullets([
        '<b>Estado</b>: pendientes, últimos signos, glucometrías, balance y registros. El número de la pestaña son los pendientes abiertos.',
        'Palomea un pendiente en cualquier modo. En App completa: <b>Nuevo pendiente</b>, prioridad, fecha y <b>Recordarme</b> (aviso local en ese teléfono).',
        'Borrar un registro en <b>Registros</b> lo borra también en el escritorio.',
        '<b>Gráficas</b>: signos, glucosa y balance. Pide al menos 2 mediciones.',
    ]))

    add(h2('ios-notas', 'Notas y documentos', toc))
    add(steps([
        ('En App completa: <b>Nota de evolución</b> (1), <b>Indicaciones</b> (2), <b>Listado de problemas</b> (3) y <b>Eventualidades</b> (4).',
         '98-ios-28-ipad-notas'),
    ]))
    add([P('La nota y las indicaciones se exportan en <b>PDF</b>; el listado de problemas en <b>.docx</b>.')])

    add(h2('ios-no-hace', 'Qué NO hace frente al escritorio', toc))
    add(bullets([
        'No restablece contraseñas ni aprueba solicitudes de acceso.',
        'No exporta la nota ni las indicaciones en Word.',
        'No desarchiva pacientes, ni renombra o borra equipos.',
        'No tiene vista semanal de agenda.',
        'No lee fotos de reportes de laboratorio (la foto es solo para la hoja de enfermería).',
        'No manda notificaciones desde el servidor: los recordatorios son locales.',
    ]))

    add(h2('ios-sync', 'Sincronización y errores', toc))
    add(bullets([
        'Se sincroniza al abrir, al volver a la app, al deslizar hacia abajo y al enviar.',
        '<b>Sin red</b> quedan en cola: signos, glucosa, balance, pendientes, notas, agenda, labs y horas de interconsulta.',
        '<b>Necesitan red</b>: alta, edición, archivo y borrado de pacientes, receta, equipos y salas.',
        'En <b>Tú</b> ves <b>En cola</b> y <b>Última sincronización</b>.',
        '<b>Cambio de mes</b>: antes de que termine el mes, deja «En cola» en 0. La app no cambia de sala mientras haya algo en cola. '
        'Ver ' + link('mes', 'El cambio de mes') + '.',
        'Si la sesión vence, vuelves al inicio de sesión y la cola <b>se conserva</b> si entras con el mismo usuario.',
    ]))
    add(box('<b>Cerrar sesión</b>, o entrar con otro usuario, <b>borra</b> la cola y los borradores de ese teléfono. '
            'Si hay cambios en cola, envíalos antes.', 'warn'))
    add(CondPageBreak(40 * mm))
    add(P('No veo pacientes', 'h3'))
    add(steps([
        ('Toca <b>Ver todos</b>: el filtro por defecto es tu equipo.', None),
        ('En <b>Tú</b> revisa la <b>Sala</b>. Cambia con <b>Cambiar de sala</b> o <b>Unirme con código</b> (código del mes actual).', None),
        ('Desliza hacia abajo con red. Si dice «La sala no tiene pacientes todavía.», abre R+ en la computadora que los tiene y deja Nube al día.', None),
    ]))


def errores_ios(add, toc):
    add(h2('f-ios', 'R+ iOS (app)', toc))
    add(table([
        ['Mensaje', 'Qué hacer'],
        ['Actualiza R+ iOS para usar Nube.', 'Actualiza R+ en TestFlight. La cola se conserva.'],
        ['Sin conexión con la Nube.', 'Revisa Wi-Fi o datos. Lo capturado queda en cola y sale solo.'],
        ['En cola, sale al tener red', 'No lo captures otra vez. Abre la app con red.'],
        ['No se guardó', 'Los datos siguen en pantalla: conecta a la red y toca Reintentar.'],
        ['No se pudo guardar en el teléfono. No cierre la app hasta que se envíe.', 'No cierres la app; conecta a la red y espera. Libera espacio.'],
        ['No hay sala activa. Abra la sala del turno en R+ de escritorio.', 'Abre R+ con Nube en una computadora de tu sala y vuelve a intentar.'],
        ['Hay cambios en cola. Envíalos antes de cambiar de sala.', 'Conecta a la red, espera «En cola 0» y cambia.'],
        ['Código no válido.', 'Pide el código del mes actual.'],
        ['No se pudieron enviar (en Tú)', 'Anota los datos, captúralos en el escritorio y toca Descartar.'],
        ['Un compañero guardó una versión más nueva. Tu cambio no se envió.', 'Revisa la versión nueva y vuelve a escribir tu cambio.'],
        ['No se pudo conectar al repositorio de laboratorio (revisa red hospital)', 'Conéctate a la red del hospital y revisa Tú → Portal de labs.'],
        ['No encontré la tabla de signos ni la de ingresos y egresos…', 'Foto de frente, hoja completa y buena luz.'],
    ], [62 * mm, CONTENT_W - 62 * mm]))
