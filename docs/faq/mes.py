"""Section: the monthly Nube room change (day 1). User checklist + technical annex."""
from pdfkit import *  # noqa: F401,F403


def seccion_mes(add, toc):
    add(h1('mes', '7b. El cambio de mes (día 1): qué pasa y qué hacer', toc))
    add([P('Cada sala tiene <b>una sala Nube por mes</b>. El día 1 a las <b>00:00 (hora de la Ciudad de México)</b> empieza una sala nueva, '
           'con <b>código nuevo</b> y <b>llave de cifrado nueva</b>. La sala nueva arranca vacía y se llena con lo que cada computadora '
           'del equipo le vuelve a mandar al conectarse. Por eso los primeros minutos u horas del día 1 son los más delicados.')])
    add(h2('mes-por-que', 'Por qué fallan cosas el día 1', toc))
    add(bullets([
        '<b>R+ no cambia de sala sola a medianoche.</b> Una computadora que quedó abierta desde la noche anterior sigue en la sala del mes pasado '
        'hasta que se cierra y se abre R+ (o se abre el panel de Nube).',
        '<b>La sala nueva se llena desde las computadoras.</b> Si la computadora que tiene a los pacientes no se ha conectado, los demás ven la sala vacía o incompleta.',
        '<b>Muchos se conectan a la vez</b> (cambio de guardia): el servidor puede responder lento o con «La Nube está saturada…». Se arregla solo en 1–2 minutos.',
        '<b>La llave de la sala la crea quien entra primero.</b> Hasta que esa persona abre R+ con Nube, algunos campos pueden verse vacíos o salir «sala no protegida», y el QR de internos dice «Esperando a que el dueño de la sala conecte a Nube.»',
        '<b>El iPad (R+ Móvil) y el QR de internos</b> se quedan con la sala del mes pasado: hay que reconectarlos.',
        '<b>Un paciente dado de alta puede reaparecer</b> si una computadora que no se enteró del alta lo vuelve a mandar a la sala nueva.',
    ]))
    add(h2('mes-checklist', 'Checklist del día 1 (hazlo en este orden)', toc))
    add(steps([
        ('<b>Cierra R+ por completo y ábrelo de nuevo</b> en cada computadora que quedó abierta desde anoche (Mac: ⌘Q). Así toma la sala del mes nuevo.', None),
        ('Abre el panel de Nube → <b>Tu sala</b>: el nombre debe decir el <b>mes nuevo</b> y el <b>Código para invitar</b> debe ser distinto al del mes pasado. '
         'Si sigue el del mes pasado, espera unos segundos con el panel abierto o reinicia R+.', '90-nube-03-tu-sala'),
        ('Si faltan pacientes: abre R+ en la computadora que <b>sí</b> los tiene y déjala ~1 minuto conectada con Nube en verde. '
         'Luego, en las demás: Diagnóstico Nube → <b>Sincronizar ahora</b> (o <b>Reintentar ahora</b> si marca error).', '90-nube-08-diagnostico-ok'),
        ('Si sale «La Nube está saturada…» o «Error del servidor»: espera 1–2 minutos y reintenta. <b>No salgas de la sala</b> ni borres datos.', None),
        ('Si no aparecen los equipos o dice «Este equipo aún no está en tu base»: espera a que una computadora del equipo se conecte y vuelve a abrir <b>Mi rotación</b>.', None),
        ('<b>iPad / R+ Móvil</b>: si muestra el censo del mes pasado o «Censo vacío en la nube», cierra sesión en el iPad y entra de nuevo; '
         'si te pide código, usa «Unirse con código» con el código nuevo del paso 2.', None),
        ('<b>Internos</b>: el R4 o admin genera de nuevo el QR (Nube → Equipo y administración → <b>QR internos</b> → <b>Mostrar QR</b>). El QR del mes pasado ya no abre los signos.', None),
        ('Si ves «sala no protegida» o campos vacíos: abre el panel de Nube (vuelve a cargar la llave). Si sigue, reinicia R+. '
         'Si persiste, avisa a quien entró primero a la sala hoy para que abra R+.', None),
        ('Si un paciente dado de alta reaparece: vuelve a darlo de alta (archívalo o elimínalo).', None),
        ('Si nada de esto funciona: Diagnóstico Nube → <b>Copiar informe</b> y mándamelo (' + link('reportar', 'cómo reportar') + ').', '93-err-503-02-copiar-informe'),
    ]))
    add(box([
        'El último día del mes, antes de medianoche, revisa que tu ícono de Nube esté en <b>verde</b> (todo enviado).',
        'El día 1, el primero que llegue (idealmente el R2/R4 de cada sala) abre R+ con Nube antes del pase: así crea la sala y su llave.',
        'Si tu computadora va a quedar encendida en la noche del cambio de mes, cierra R+ antes de irte.',
    ], 'tip', 'Para evitarlo'))

    # ── Technical annex (for the maintainer) ───────────────────────────
    add(h1('mes-tecnico', 'Anexo técnico: riesgos del cambio de mes y prevención en código', toc))
    add([P('Para el mantenedor. Revisión del código de la versión 8.6.2 (rutas relativas a <font face="Mono">packages/core/</font>). '
           'Lo marcado como «verificado» se leyó en el código; «inferido» es probable pero no se reprodujo.', 'small')])
    add(h2('mes-riesgos', 'Riesgos encontrados', toc))
    add(table([
        ['#', 'Riesgo', 'Dónde', 'Efecto para el usuario'],
        ['R1', 'Carrera al crear la sala: <i>ensure-turn</i> hace SELECT y luego INSERT sin capturar el UNIQUE(sala, turn_key). El segundo dispositivo recibe 500. (verificado)',
         'cloud/sync-worker/src/rooms.js (handleEnsureTurn)', '«La Nube está saturada…» engañoso; ese equipo se queda en la sala vieja.'],
        ['R2', 'No hay cambio automático de sala a medianoche: ensure-turn solo corre al arrancar, al abrir Conexión, al unirse a equipo, en onboarding o ante <i>not_member</i>. (verificado)',
         'cloud-sync/autostart.mjs, panel-conexion.mjs, sync-runtime-cycle.mjs', 'Las Mac abiertas desde la noche siguen en el mes pasado.'],
        ['R3', 'Si ensure-turn falla al arrancar, el runtime arranca con el roomId guardado (mes pasado) sin avisar. (verificado)',
         'cloud-sync/autostart.mjs', 'Sincroniza «bien» pero en la sala equivocada.'],
        ['R4', 'Cambio de sala a mitad de sesión no reinicia el runtime: el WebSocket sigue en la sala vieja y no se re-siembra el censo (initialCloudSeedScheduled). (verificado; badge falso «no protegida» inferido)',
         'connection-panel.mjs, room-sync-ws-internals.mjs, mutate-bridge.mjs', 'Pacientes no llegan a la sala nueva; avisos de cifrado falsos.'],
        ['R5', 'La sala nueva nace vacía; se llena por re-siembra de cada cliente. Las lápidas (borrados) no pasan. (verificado; reaparición de altas inferida)',
         'rooms.js (emptyRoomState), mutate-bridge.mjs', 'Censo incompleto el día 1; altas que reaparecen.'],
        ['R6', 'Dueño = quien llama ensure-turn primero, incluso vía ensureTurnRoomForSala para otras salas; solo el dueño crea la DEK. Miembros con dek:null siguen en texto plano. (verificado)',
         'cloud-clinical-ops-sala.mjs, room-dek.js, room-dek.mjs', 'Sala sin llave E2E; QR de internos «Esperando al dueño».'],
        ['R7', 'Cuota maxRoomsCreatedPerUser = 10 cuenta todas las salas históricas, sin filtrar por mes ni purgar. (verificado)',
         'rooms.js (countOwnedRooms), quotas.js', 'Usuarios que suelen llegar primero reciben «Límite de salas creadas (10)».'],
        ['R8', 'R+ Móvil no llama ensure-turn y la resolución de sala activa prefiere la de mayor revisión (la vieja). (según auditoría)',
         'rooms.js (resolveActiveRoomForUser), cloud-mobile/resolve-active-room.mjs', 'iPad atorado en el mes pasado.'],
        ['R9', 'Interno: el token sobrevive el mes pero la subllave #k= es de la DEK del mes; fallback elige la sala de mayor revisión de cualquier mes. (según auditoría)',
         'interno/room-resolve.js, panel-interno-qr.mjs', 'QR viejo no descifra; vitales rechazados hasta que se siembre la sala.'],
        ['R10', 'Memoria de «Salir de la sala» usa el reloj del dispositivo y se borra al cambiar de mes. (verificado)',
         'ensure-turn-room.mjs (skipLeftTurnRoom, currentTurnKey)', '«Salir» se deshace el día 1.'],
        ['R11', 'Texto «Reintentar cola» en avisos; el botón real se llama «Reintentar ahora». (verificado)',
         'cloud-sync-diagnostics-human-issues.mjs, panel-conexion-handlers.mjs', 'El usuario busca un botón que no existe.'],
    ], [10 * mm, 62 * mm, 46 * mm, CONTENT_W - 118 * mm]))
    add([P('Contexto: los commits b5f8b17, b4c20c9, ad261d6, 1f4f64c, cd923f1 y 55f0e9c llegaron el 2026-12-01 (día de cambio de mes) y atienden la ola de '
           'pulls since=0, uniones a equipo y re-siembras, consistente con R1–R5.', 'small')])
    add(h2('mes-prevencion', 'Prevención propuesta (por impacto / esfuerzo)', toc))
    add(table([
        ['Prioridad', 'Cambio', 'Dónde', 'Esfuerzo'],
        ['1', 'Hacer ensure-turn idempotente: capturar el error UNIQUE, volver a leer la sala y unirse como miembro.', 'rooms.js handleEnsureTurn', 'Bajo'],
        ['2', 'Detectar el cambio de mes en el ciclo de sync (comparar snap.turnKey con el mes del servidor, p. ej. un campo turnKey en la respuesta de pull o el header Date) '
              'y correr ensure-turn + reiniciar runtime (WebSocket) + reiniciar la re-siembra. Reintentar ensure-turn con backoff si falla al arrancar en vez de usar la sala vieja.',
         'sync-runtime-cycle.mjs, autostart.mjs, mutate-bridge.mjs', 'Medio'],
        ['3', 'Resolver la sala activa ordenando por turn_key DESC antes que revisión; nunca regresar a un mes anterior. R+ Móvil e Interno con la misma lógica.',
         'rooms.js, cloud-mobile/resolve-active-room.mjs, interno/room-resolve.js', 'Bajo'],
        ['4', 'Cuota de salas: contar solo el turn_key actual (o excluir salas de meses pasados).', 'rooms.js countOwnedRooms', 'Bajo'],
        ['5', 'Que ensureTurnRoomForSala solo se una (createIfMissing:false) y no cree salas ajenas; permitir que un miembro cree la DEK tras un periodo de gracia; reintentar carga de DEK mientras sea null.',
         'cloud-clinical-ops-sala.mjs, room-dek.js, room-dek.mjs', 'Medio'],
        ['6', 'Pre-crear las salas del mes con el cron (p. ej. 05:55 UTC del día 1) y añadir jitter a la re-siembra para repartir la carga.', 'cron del Worker, mutate-bridge.mjs', 'Medio'],
        ['7', 'Sembrar la sala nueva desde la del mes anterior (entradas, pendientes, agenda, clinicalOps y lápidas). Requiere resolver la llave: traspaso de DEK o una DEK por sala que dure entre meses.',
         'Worker + room-dek', 'Alto'],
        ['8', 'Ventana de gracia 24–48 h: el Worker responde «moved» a pushes a la sala del mes pasado para disparar ensure-turn en el cliente.', 'sync.js / rooms.js', 'Medio'],
        ['9', 'UI: banner «Nueva sala del mes — código nuevo: XXXXXX; regenera el QR de internos» cuando cambie turnKey; mostrar el mes junto al código; corregir «Reintentar cola» → «Reintentar ahora».',
         'panel-conexion*, diagnostics', 'Bajo'],
        ['10', '«Salir de la sala»: guardar el mes del servidor (snap.turnKey) y no borrar el marcador solo por cambio de mes si se salió en los últimos días.', 'ensure-turn-room.mjs', 'Bajo'],
    ], [16 * mm, 92 * mm, 48 * mm, CONTENT_W - 156 * mm]))
    add(box('Mínimo recomendado antes del próximo día 1: 1, 2, 3, 4 y 9. Juntos eliminan el 500 por carrera, las Mac atoradas en el mes viejo, '
            'el iPad en la sala equivocada y el límite de salas, y avisan al usuario del código nuevo.', 'info', 'Recomendación'))
