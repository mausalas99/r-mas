/** Help center articles and quick help modal. */
import { settingsHelpBridge } from './bridges.mjs';
import { closeSettingsDropdown } from './settings-dropdown.mjs';
import { getSettingsHelpRuntime } from './runtime.mjs';



// Guide for the doctor in charge of R+ on a ward. Button labels are the ones the UI shows.
const steps = (...items) =>
  '<ol style="margin:4px 0 8px 20px;padding:0;"><li>' + items.join('</li><li>') + '</li></ol>';
const list = (...items) => '<ul><li>' + items.join('</li><li>') + '</li></ul>';
const h = (text) => '<p><strong>' + text + '</strong></p>';

const ADMIN_PANEL =
  'Pulsa el botón de Nube (<strong>⇄</strong>) → <strong>Opciones</strong> → <strong>Administración</strong>.';

const A_CARGO_ARTICLES = [
  {
    id: 'a-cargo-codigo-sala',
    title: 'A cargo: cambiar el código de la sala',
    keywords: 'persona a cargo rotar cambiar codigo sala equipo nube alguien se fue invitacion',
    html:
      '<p>El <strong>código de sala</strong> sirve para unirse a la sala en Nube. Cámbialo cuando alguien deja el equipo.</p>' +
      '<p>Cambiar el código <strong>no saca</strong> a quien ya está dentro. Primero quita a la persona (ver «A cargo: agregar o quitar personas»).</p>' +
      steps(
        'Usa una computadora que ya esté dentro de esa sala.',
        ADMIN_PANEL,
        'Abre <strong>Salas</strong>.',
        'En la tarjeta de la sala, pulsa <strong>···</strong> → <strong>Cambiar código</strong>.',
        'Confirma la pregunta.',
        'Vuelve a <strong>···</strong> → <strong>Copiar invitación</strong> y manda el código nuevo a tu equipo.',
        'Si usas <strong>QR internos</strong> (en Opciones), pulsa ahí <strong>Rotar token</strong>.'
      ) +
      h('Salió bien si') +
      '<p>Aparece el aviso «Nuevo código: …».</p>' +
      h('Si falla') +
      list(
        '«Cambia el código desde un equipo que esté en esa sala» o «Este equipo no tiene la llave de cifrado»: hazlo desde otra computadora de la sala.',
        '«Se requiere rol admin»: tu cuenta no es administrador (ver «A cargo: nombrar otro administrador»).'
      )
  },
  {
    id: 'a-cargo-codigos-perdidos',
    title: 'A cargo: código de administración y otros códigos perdidos',
    keywords: 'persona a cargo recuperar perdido olvidado codigo administracion admin contraseña base bloqueada rescate',
    html:
      '<p>R+ tiene varios códigos. Son distintos.</p>' +
      h('1. Código de administración (de una computadora)') +
      '<p>Activa <strong>Privilegios de administración</strong> en Mi perfil. <strong>Si se pierde, no se puede recuperar ni borrar desde la app.</strong> Necesita ayuda técnica.</p>' +
      list(
        'Tras varios intentos fallidos, R+ pide esperar 15 minutos.',
        'La administración de Nube no pide este código. Depende del rol de tu cuenta.',
        'Si aún lo sabes, puedes cambiarlo en Mi perfil → <strong>Cambiar código</strong>.',
        'Anótalo y guárdalo en un lugar seguro del servicio.'
      ) +
      h('2. Contraseña de Nube de una persona') +
      steps(
        'Si la persona tiene su código de recuperación: en la entrada de Nube, <strong>¿Olvidaste tu contraseña?</strong> → <strong>Recuperar cuenta</strong>.',
        'Si no lo tiene, el administrador entra a ' + ADMIN_PANEL,
        'Abre <strong>Usuarios</strong>, pulsa <strong>⋯</strong> en la persona → <strong>Restablecer clave</strong>.',
        'Escribe una contraseña temporal de al menos 10 caracteres y entrégasela.'
      ) +
      h('3. Base bloqueada en una computadora') +
      steps(
        'En la pantalla <strong>Recuperar acceso a la base</strong>, escribe el código de recuperación de esa computadora.',
        'Es el código que se mostró una vez al configurar R+ ahí.',
        'Pulsa <strong>Recuperar acceso</strong>.'
      ) +
      '<p>Sin ese código, la app no puede abrir esa base. <strong>No borres nada.</strong> Pide ayuda técnica.</p>' +
      h('4. Llave de rescate de una sala') +
      '<p>Es una copia protegida de la llave de la sala. Vive en la computadora que creó la sala. <strong>No hay botón para usarla.</strong> No borres ni formatees esa computadora sin ayuda técnica.</p>'
  },
  {
    id: 'a-cargo-respaldo',
    title: 'A cargo: hacer y restaurar un respaldo',
    keywords: 'persona a cargo respaldo copia seguridad restaurar importar exportar recuperar datos',
    html:
      h('Hacer un respaldo') +
      steps(
        'Abre <strong>Ajustes</strong> → <strong>Respaldos</strong>.',
        'En <strong>Respaldo completo</strong>, pulsa <strong>Guardar…</strong>.',
        'Guarda el archivo <strong>R-plus-respaldo-….json</strong> en un lugar seguro del hospital.'
      ) +
      '<p>Salió bien si dice «Respaldo descargado» con el número de pacientes. El archivo <strong>no está cifrado</strong> y tiene datos de pacientes.</p>' +
      '<p>En <strong>Auto-respaldo</strong> puedes elegir <strong>Diario</strong> o <strong>Semanal</strong>.</p>' +
      '<p>Esas copias se guardan <strong>dentro de R+</strong>, con la misma contraseña. Para volver a una, ve a <strong>Copias diarias dentro de R+</strong> y pulsa <strong>Restaurar…</strong>.</p>' +
      '<p>Antes, R+ dejaba cada día un archivo <strong>R-plus-auto-respaldo-….json</strong> en Descargas. Esos archivos tienen datos de pacientes sin contraseña. R+ ya no los hace. Puedes borrarlos a mano.</p>' +
      h('Restaurar') +
      '<p><strong>Cuidado:</strong> reemplaza todos los pacientes y datos de esta computadora.</p>' +
      steps(
        'Primero haz un respaldo nuevo de lo que hay ahora.',
        'En <strong>Respaldo completo</strong>, pulsa <strong>Restaurar…</strong>.',
        'Elige el archivo, revisa cuántos pacientes trae y pulsa <strong>Continuar</strong>.',
        'R+ se recarga solo. Revisa la lista de pacientes.'
      ) +
      h('Si te equivocaste de archivo') +
      '<p>En la misma pantalla, bajo «Copia automática antes de importar todo», pulsa <strong>Restaurar esa copia…</strong>.</p>' +
      h('Ojo') +
      list(
        'Para traer un solo paciente, usa <strong>Un paciente</strong>. No reemplaza todo.',
        'Nube no sustituye al respaldo.'
      )
  },
  {
    id: 'a-cargo-personas',
    title: 'A cargo: agregar o quitar personas',
    keywords: 'persona a cargo nuevo integrante alta baja quitar eliminar deshabilitar usuario solicitud unirse equipo',
    html:
      h('Agregar') +
      steps(
        'La persona abre el botón de Nube (<strong>⇄</strong>) y pulsa <strong>Crear cuenta</strong>.',
        'Debe guardar su código de recuperación.',
        'Si pidió sala: tú abres ' + ADMIN_PANEL + ' Luego <strong>Solicitudes</strong>, elige la sala y pulsa <strong>Aprobar</strong>.',
        'Si no: dale el código de sala. Lo escribe en <strong>Código de sala</strong> → <strong>Unirse con código</strong>.',
        'En <strong>Usuarios</strong>, pulsa <strong>⋯</strong> en la persona y revisa <strong>Sala</strong>, <strong>Rango</strong> y <strong>Equipo</strong>.'
      ) +
      '<p>Salió bien si la persona aparece en Usuarios y ve a los pacientes de su equipo.</p>' +
      h('Quitar') +
      steps(
        'Pide a la persona que revise que su Nube diga «Todo al día».',
        ADMIN_PANEL,
        'Abre <strong>Usuarios</strong> y pulsa <strong>⋯</strong> en la persona.',
        'Pulsa <strong>Quitar</strong> y lee la pregunta antes de confirmar.',
        'Después cambia el código de la sala.'
      ) +
      h('Otras opciones de la cuenta') +
      list(
        '<strong>Revocar</strong>: cierra sus sesiones abiertas. Puede volver a entrar.',
        '<strong>Deshabilitar</strong>: bloquea la cuenta. <strong>No hay botón para reactivarla.</strong>',
        '<strong>Eliminar Nube</strong>: borra la cuenta. Si era dueña de una sala sin más miembros, esa sala se borra.'
      ) +
      '<p>Lo que la persona ya tiene guardado en su computadora no se borra a distancia.</p>'
  },
  {
    id: 'a-cargo-sync-detenido',
    title: 'A cargo: la sincronización se detuvo',
    keywords: 'persona a cargo nube sync sincronizacion detenida sin conexion cambios en espera error pendiente',
    html:
      h('Qué se ve') +
      '<p>El botón de Nube dice «Cambios en espera», «Reconectando», «Sin conexión Nube» o «Hay un problema con Nube».</p>' +
      h('Qué intentar, en orden') +
      steps(
        'Revisa el internet de la computadora.',
        'Pulsa el botón de Nube → <strong>Sincronizar</strong>.',
        'Si pide iniciar sesión, entra con tu usuario.',
        'Cierra R+ y ábrelo otra vez.',
        'Ve a <strong>⇄</strong> → <strong>Opciones</strong> → <strong>Diagnóstico nube</strong>. Toca la alerta para ver sus pasos.',
        'Ahí mismo, en <strong>Forzar sincronización</strong>, pulsa <strong>Forzar</strong>.',
        'Si sigue igual, pulsa <strong>Copiar informe</strong> y mándalo a quien dé soporte.'
      ) +
      h('Cuándo hay riesgo') +
      '<p>Los cambios en espera están solo en esa computadora. El resto del equipo no los ve.</p>' +
      '<p>Mientras haya cambios en espera o error:</p>' +
      list(
        'No pulses <strong>Cerrar sesión</strong> ni <strong>Salir de la sala</strong>.',
        'No restaures un respaldo completo ni borres R+.',
        'Haz un respaldo: Ajustes → Respaldos → Respaldo completo → Guardar….',
        'Pasa la guardia confirmando lo importante de viva voz o por escrito.'
      ) +
      '<p>Si falla en todas las computadoras a la vez, puede ser el servicio de Nube. <strong>Eso no se arregla desde la app.</strong></p>'
  },
  {
    id: 'a-cargo-administrador',
    title: 'A cargo: nombrar otro administrador',
    keywords: 'persona a cargo relevo entregar administrador rol admin sucesor clave de sesion',
    html:
      '<p>Ten siempre <strong>dos administradores</strong>. Nombra al relevo antes de irte.</p>' +
      steps(
        'Un administrador actual abre ' + ADMIN_PANEL,
        'Abre <strong>Usuarios</strong> y pulsa <strong>⋯</strong> en la persona.',
        'En <strong>Cuenta nube</strong>, elige <strong>Admin</strong> y pulsa <strong>Rol</strong>.',
        'La persona nueva abre Administración y comprueba que ve Usuarios y Salas.'
      ) +
      '<p>Si no queda ningún administrador, hace falta la <strong>Clave de sesión</strong> del servicio. Esa clave no está dentro de R+. Pídela a quien mantiene el servicio y guárdala en un lugar seguro.</p>' +
      '<p>Con la clave: en Administración, escríbela en el cuadro de arriba y pulsa <strong>Promover a admin</strong>.</p>'
  }
];

var HELP_ARTICLES = [
  {
    id: 'modo-guardia',
    title: 'Modo Guardia',
    keywords: 'guardia modo chip tablero turno censo alcance rango solo entregados toggle nube',
    html:
      '<p><strong>Modo Guardia</strong> es una vista de trabajo centrada en el turno: censo, entrega y monitoreo. Se abre desde el botón <strong>Guardia</strong>, junto a Sala e IC, al lado de <strong>Mi rotación</strong>.</p>' +
      '<ul>' +
      '<li><strong>Chip Guardia</strong>: entra y sale sin bloquear Laboratorio ni Paciente.</li>' +
      '<li><strong>Franja Nube · sala · equipo</strong>: confirma conexión Nube, sala del turno y equipo activo antes de confiar en el censo compartido.</li>' +
      '<li><strong>Alcance</strong>: R1 ve su equipo; R4 ve el censo de la sala (Filtros censo por sala; grilla subdividida por equipo). La barra de contexto resume sala y turno.</li>' +
      '<li><strong>Censo: todos / solo entregados</strong>: filtra la grilla (independiente del flujo Entrega).</li>' +
      '<li>Pulsa de nuevo <strong>Guardia</strong> para volver a la vista Normal.</li>' +
      '</ul>'
  },
  {
    id: 'modo-entrega',
    title: 'Modo Entrega y pendientes',
    keywords: 'entrega handoff roster pendientes v2 fase turno documentar paciente',
    html:
      '<p><strong>Modo Entrega</strong> documenta el handoff entre turnos antes del monitoreo activo.</p>' +
      '<ul>' +
      '<li><strong>Barra de fase</strong>: guía entrega (~16:00), turno activo y cierre.</li>' +
      '<li><strong>Por paciente</strong>: modal de entrega con equipo entrante, handoff y pendientes.</li>' +
      '<li><strong>Roster</strong>: lista quién falta por documentar antes de pasar al turno.</li>' +
      '<li><strong>Pendientes v2</strong>: plantillas por servicio y seguimiento estructurado entre turnos.</li>' +
      '<li><strong>Finalizar turno</strong>: agrupa pendientes abiertos por equipo de origen para enviar handoff diurno; cerrar sin enviar no borra pendientes.</li>' +
      '</ul>'
  },
  {
    id: 'nube-conexion-turno',
    title: 'Nube, equipos y móvil',
    keywords: 'nube cloud conexion livesync sala directorio mi rotacion ipad mobile qr invitacion r+ cloud interno mip',
    html:
      '<p>El turno se sincroniza con <strong>Nube</strong>. No hace falta un Mac anfitrión en la Wi‑Fi del hospital.</p>' +
      '<ul>' +
      '<li><strong>⇄ Nube</strong>: cuenta Nube, sala del equipo y estado de sincronización.</li>' +
      '<li><strong>Equipo</strong>: en <strong>⇄ Nube → Opciones → Equipo</strong>: @usuario, equipos e integrantes (se publican por clinicalOps a la sala).</li>' +
      '<li><strong>Directorio de usuarios</strong>: quién está en la sala; el admin asigna a equipos desde Equipo.</li>' +
      '<li><strong>iPad / R+ Móvil</strong>: enlace o QR en <strong>⇄ → Opciones → iPad / R+ Móvil</strong>; inicia sesión con la misma cuenta Nube.</li>' +
      '<li><strong>QR Internos (MIP)</strong>: enlace Nube para pregrado; sin IP local ni LAN.</li>' +
      '<li><strong>Censo</strong>: R1 por equipo; R4 con divisores por equipo en la grilla; sincronización discreta en segundo plano.</li>' +
      '</ul>'
  },
  {
    id: 'rotacion-equipos',
    title: 'Rotación mensual y herencia de pacientes',
    keywords: 'rotacion nueva rotacion rejoin heredar pacientes equipo mes sala ciclo mi rotacion unirse archivar',
    html:
      '<p>Cada mes los equipos de guardia rotan. R+ te guía para no perder el hilo del censo compartido.</p>' +
      '<ul>' +
      '<li><strong>Nueva rotación</strong>: si ya estuviste en un equipo, R+ puede pedirte confirmar sala y abrir <strong>⇄ → Opciones → Equipo</strong> para unirte al equipo del mes.</li>' +
      '<li><strong>Heredar pacientes</strong>: al unirte a un equipo nuevo, el asistente te deja traer pacientes de tu equipo anterior (misma sala/ciclo sugerido) sin reasignar uno por uno.</li>' +
      '<li><strong>R4 / admin</strong>: publica equipos nuevos en <strong>Equipo</strong> para que el resto se una.</li>' +
      '</ul>' +
      '<p style="font-size:13px;color:var(--text-muted);margin:0;">¿Censo vacío tras rotar? Confirma Nube en ⇄, revisa la franja sala/equipo en Guardia y abre <strong>Opciones → Equipo</strong>.</p>'
  },
  {
    id: 'estructura',
    title: 'Cómo está armada R+',
    keywords: 'estructura pestañas paciente laboratorio manejo agenda resumen clinico salida labs tendencias cultivos censo alta incompleto',
    html:
      '<p>Cuatro áreas: <strong>Paciente</strong>, <strong>Laboratorio</strong>, <strong>Manejo</strong> y <strong>Agenda</strong>.</p>' +
      '<ul>' +
      '<li><strong>Paciente</strong> abre en <strong>Resumen</strong>. Grupos: Resumen · Clínico · Salida. Atajo <strong>⌘/Ctrl+1</strong> (repite para ciclar).</li>' +
      '<li><strong>Laboratorio</strong>: Labs · Tendencias · Cultivos. Atajo <strong>⌘/Ctrl+2</strong> (repite para ciclar).</li>' +
      '<li><strong>Manejo</strong> es la receta hospitalaria (no está dentro de Paciente). <strong>Agenda</strong> concentra procedimientos del turno. Atajo <strong>⌘/Ctrl+4</strong>.</li>' +
      '<li>En <strong>Sala</strong>, la columna izquierda es el <strong>censo</strong>: <strong>+ Nuevo paciente</strong> da de alta; sin cuarto, cama o servicio la tarjeta queda incompleta.</li>' +
      '<li>En <strong>Interconsultas</strong> no hay columna lateral: la pestaña Paciente abre un <strong>tablero de equipos</strong> (guardia, postguardia, activo). Toca un paciente para ver su Resumen; <strong>← Tablero</strong> o <strong>Esc</strong> regresa.</li>' +
      '</ul>'
  },
  {
    id: 'primer-paciente',
    title: 'Tu primer paciente',
    keywords: 'agregar paciente nuevo registro edad sexo cuarto cama duplicado incompleto alta censo',
    html:
      '<p>En <strong>Sala</strong>, agrega un paciente desde la barra lateral con <strong>+ Nuevo paciente</strong> o desde un reporte de laboratorio procesado (<strong>Agregar paciente</strong>). En <strong>Interconsultas</strong> (sin barra lateral) los pacientes llegan al tablero al procesar un reporte de laboratorio.</p>' +
      '<ul>' +
      '<li>Nombre y registro bastan para empezar. <strong>Cuarto</strong>, <strong>cama</strong> y <strong>servicio</strong> cierran el censo: si faltan, la tarjeta queda <strong>incompleta</strong>: ábrela y completa.</li>' +
      '<li>R+ avisa si detecta el mismo nombre o registro para evitar duplicados.</li>' +
      '<li>Con <strong>Nube</strong> conectado, el alta se comparte con el equipo de la sala. Sin Nube, queda en este equipo.</li>' +
      '</ul>'
  },
  {
    id: 'nube-vs-respaldo',
    title: 'Nube vs respaldos entre equipos',
    keywords: 'nube cloud conexion sala equipo respaldo sync paquete sincronizar vivo copia snapshot exportar',
    html:
      '<p>R+ usa dos ideas distintas que no compiten; sirven para cosas diferentes:</p>' +
      '<ul>' +
      '<li><strong>Nube:</strong> trabajar en <strong>sesión</strong> con el equipo en la <strong>misma sala Nube</strong>. Colaboración en tiempo real; no sustituye un respaldo local de tu historial.</li>' +
      '<li><strong>Respaldos (Ajustes → Respaldos):</strong> guardar y cargar <strong>archivos</strong>, copias automáticas y <strong>archivo cifrado</strong> para mover o recuperar el contenido clínico entre computadoras o después del turno.</li>' +
      '</ul>' +
      '<p style="font-size:13px;color:var(--text-muted);margin:0;">¿Continuar el mismo caso en otro equipo físico sin Nube? Usa <strong>exportar/importar</strong>. ¿Ver en vivo lo que hace el equipo en sala? Usa la <strong>Nube</strong>.</p>'
  },
  {
    id: 'laboratorio',
    title: 'Laboratorio: procesar',
    keywords: 'lab laboratorio procesar reporte diagrama gamble bh quimica copiar labs tendencias cultivos historial',
    html:
      '<p>Pega el reporte del laboratorio en el cuadro de texto de la pestaña <strong>Laboratorio</strong> y pulsa <strong>Procesar</strong>. R+ reconoce biometría, química, electrolitos, gasometría, pruebas hepáticas y más.</p>' +
      '<ul>' +
      '<li>Dentro de Laboratorio: <strong>Labs</strong> (diagramas y tabla), <strong>Tendencias</strong> (mini-gráficas en el tiempo) y <strong>Cultivos</strong>.</li>' +
      '<li>Cada diagrama tiene un botón <strong>Copiar</strong> para pegarlo como texto en otro sistema.</li>' +
      '<li>Los valores fuera de rango se resaltan en rojo.</li>' +
      '<li>En <strong>Labs</strong> ves cada envío guardado; puedes cambiar de fecha, <strong>Consolidar</strong> envíos del mismo día o <strong>Eliminar</strong> un conjunto si fue un error.</li>' +
      '</ul>'
  },
  {
    id: 'nota-evolucion',
    title: 'Nota de evolución',
    keywords: 'nota evolucion docx generar expediente soap vitales diagnosticos plantilla',
    html:
      '<p>En <strong>Paciente → Clínico → Notas</strong> completa fecha, hora, signos vitales, interrogatorio, evolución, estudios, diagnósticos y tratamiento.</p>' +
      '<ul>' +
      '<li>En modo <strong>Sala</strong>, el párrafo estructurado (N/V/HD/HI/NM) se arma en <strong>Estado actual</strong> y se copia a la nota.</li>' +
      '<li>En <strong>Interconsulta</strong>, desde <strong>Medicamentos</strong> puedes volcar dosis a la plantilla SOAP o al tratamiento.</li>' +
      '<li><strong>Generar Nota (.docx)</strong> crea el documento con membrete (generador nativo en Node); la carpeta de salida está en <strong>Ajustes</strong>.</li>' +
      '<li><strong>Exportar paciente</strong> exporta el paciente activo en el formato elegido en Ajustes (Word, HTML o TXT). El botón muestra ese formato.</li>' +
      '<li>Los datos se guardan por paciente en este equipo.</li>' +
      '</ul>'
  },
  {
    id: 'eventualidades',
    title: 'Eventualidades (Sala)',
    keywords: 'eventualidades bitacora intercurrencia dia clinico sala registro',
    html:
      '<p><strong>Paciente → Clínico → Eventualidades</strong> guarda hechos clínicos del turno con fecha y texto libre (orden cronológico).</p>' +
      '<p style="font-size:13px;color:var(--text-muted);margin:0;">Complementa <strong>Estado actual</strong> (monitoreo estructurado). No sustituye la nota de evolución en Interconsulta.</p>'
  },
  {
    id: 'estado-actual',
    title: 'Estado actual y monitoreo (Sala)',
    keywords: 'estado actual monitoreo vitales glu glucometria insulina balance hidrico entradas salidas io tendencias medicamentos confirmacion sala clinico segmento',
    html:
      '<p>En modo <strong>Sala</strong>, <strong>Paciente → Clínico → Estado actual</strong> concentra el <strong>monitoreo</strong> del turno antes de pasar todo a la nota.</p>' +
      '<ul>' +
      '<li><strong>Signos vitales</strong> estructurados con resaltado si salen del rango esperado.</li>' +
      '<li><strong>Glucometrías / insulina</strong>: registro y lectura rápida en el mismo panel.</li>' +
      '<li><strong>Balance hídrico (I/O)</strong>: entradas y salidas por turno (T1/T2/T3), más una sección de <strong>otras fuentes cuantificables</strong> (ultrafiltrado, drenaje, toracocentesis o una fuente propia con <strong>+ Otra…</strong>) fuera de los turnos.</li>' +
      '<li>Si hay una <strong>hemodiálisis pendiente</strong>, el registro del día muestra un aviso con botón <strong>No fue hoy</strong> para posponerlo sin cerrar el pendiente.</li>' +
      '<li>Al <strong>copiar</strong> el texto compilado, los encabezados de zona, medicamentos y signos vitales pegan en <strong>negritas reales</strong> en Word, Docs o Gmail — ya no como asteriscos sueltos.</li>' +
      '<li><strong>Tendencias</strong>: vista compacta cuando hay historia de laboratorio útil.</li>' +
      '<li><strong>Medicamentos</strong>: propuesta desde la receta hospitalaria para <strong>confirmar</strong> dosis vigentes antes de cerrar texto. Los marcados <strong>PARA SOLUCIÓN STANFORD</strong> se agrupan en una sola línea.</li>' +
      '</ul>' +
      '<p style="font-size:13px;color:var(--text-muted);margin:0;">En <strong>Sala</strong>, copia el texto compilado desde el historial o el botón flotante de copiar hacia la nota. En <strong>Interconsulta</strong>, <strong>Enviar a nota</strong> vuelca el texto a la evolución y abre la pestaña Notas (pide confirmar si ya hay texto).</p>'
  },
  {
    id: 'indicaciones',
    title: 'Indicaciones médicas',
    keywords: 'indicaciones dieta cuidados medicamentos estudios interconsultas otros docx',
    html:
      '<p>En <strong>Paciente → Indicaciones</strong> arma la hoja por secciones (dieta, cuidados, medicamentos, estudios, interconsultas y otros).</p>' +
      '<ul>' +
      '<li>Define <strong>plantillas por defecto</strong> en Mi Perfil para prellenar dieta, cuidados y medicamentos.</li>' +
      '<li><strong>Generar Indicaciones (.docx)</strong> produce la hoja final con el membrete del hospital.</li>' +
      '<li><strong>Exportar paciente</strong> exporta el paciente activo de un solo clic, en el formato elegido en Ajustes (Word, HTML o TXT).</li>' +
      '</ul>'
  },
  {
    id: 'medicamentos-receta',
    title: 'Medicamentos (receta hospitalaria)',
    keywords: 'medicamentos receta tsv hospital soap tratamiento analgesia abx antihta vasopresores copiar',
    html:
      '<p>En la pestaña <strong>Manejo</strong> pegas el listado copiado del sistema hospitalario (columnas separadas por tabulador) y pulsas <strong>Receta</strong>.</p>' +
      '<p>En <strong>SOME</strong>, para reutilizar el mismo bloque, copia normalmente <strong>desde la columna Fecha y hora</strong> hasta el <strong>final de la sección</strong> de medicamentos y pégalo en R+.</p>' +
      '<ul>' +
      '<li><strong>Excl.</strong> excluye el fármaco del texto de egreso; <strong>SOAP</strong> marca qué filas se volcarán a la plantilla SOAP o al tratamiento.</li>' +
      '<li>La vista previa inferior agrupa por categoría (analgésicos, antiHTA, antibióticos, vasopresores, otros). Los <strong>PARA SOLUCIÓN STANFORD</strong> se muestran agrupados en una sola línea.</li>' +
      '<li>Los renglones de <strong>ESTUDIOS de imagen</strong> (TAC, RM, RX, USG y similares) y <strong>PROCEDIMIENTO</strong> del mismo pegado se agregan como <strong>Pendientes</strong> automáticamente.</li>' +
      '<li><strong>Añadir a Tratamiento</strong> inserta líneas en la nota; <strong>Abrir plantilla SOAP</strong> rellena los campos del modal según esa clasificación.</li>' +
      '<li><strong>Copiar</strong> en la tarjeta inferior genera texto tipo nota de egreso.</li>' +
      '<li>Atajos: <strong>Ctrl/⌘ + 3</strong> cicla Manejo actual ↔ Perfil histórico; <strong>Ctrl/⌘ + Shift + 3</strong> alterna Completa / Nombre+Día; <strong>Ctrl/⌘ + M</strong> es alias de Medicamentos.</li>' +
      '</ul>'
  },
  {
    id: 'medicamentos-administracion',
    title: 'Medicamentos: panel de administración',
    keywords: 'medicamentos administracion horario checklist prn dosis administrado no administrado ocultar',
    html:
      '<p>En modo <strong>Sala</strong>, <strong>Paciente → Clínico → Medicamentos</strong> muestra una cuadrícula del turno: un renglón por fármaco con horario fijo y una columna por hora.</p>' +
      '<ul>' +
      '<li>Cada celda nace <strong>administrada</strong>; haz clic (o Enter/Espacio) solo cuando <strong>no</strong> se dio esa toma.</li>' +
      '<li>Los medicamentos <strong>PRN</strong> (por razón necesaria) no aparecen en la cuadrícula: usa el botón flotante <strong>PRN</strong> para elegir hora y <strong>Registrar</strong> cada dosis administrada; cada registro queda como una etiqueta que puedes quitar.</li>' +
      '<li>El botón <strong>×</strong> en un renglón lo oculta de la vista del día; queda listado abajo para volver a <strong>Mostrar</strong>lo.</li>' +
      '<li>La cuadrícula se reinicia cada día; lo que ocultaste se mantiene oculto al día siguiente.</li>' +
      '</ul>'
  },
  {
    id: 'respaldo',
    title: 'Respaldo y portabilidad',
    keywords: 'respaldo backup copia seguridad exportar importar paciente rango sync pasarela equipos auditoria',
    html:
      '<p><strong>¿Nube o respaldo?</strong> Lee primero <strong>Nube vs respaldos entre equipos</strong> en este centro de ayuda.</p>' +
      '<p>R+ ofrece varias vías para mover o resguardar datos desde <strong>Ajustes</strong>:</p>' +
      '<ul>' +
      '<li><strong>Respaldo completo</strong>: un archivo con pacientes, notas, indicaciones y labs. Se restaura con el mismo botón.</li>' +
      '<li><strong>Un paciente</strong> o <strong>Por rango o varios</strong> (fechas o selección del censo) para mover casos específicos.</li>' +
      '<li><strong>Copia automática</strong> guarda hasta 14 snapshots locales rotativos.</li>' +
      '<li><strong>Archivo cifrado</strong> con contraseña para combinar datos entre equipos sin pisar los del otro lado.</li>' +
      '<li><strong>Registro de auditoría</strong>: descarga un archivo con exportaciones e importaciones relevantes.</li>' +
      '</ul>'
  },
  {
    id: 'actualizacion',
    title: 'Actualizar R+',
    keywords:
      'actualizacion actualizar update instalar reiniciar rollback version downgrade restaurar estable reparacion native binding',
    html:
      '<p>R+ busca nuevas versiones al iniciar y, en silencio, al usar <strong>Actualizar labs</strong> o al cambiar de paciente (como máximo cada 30 min). Si hay una versión nueva, aparece el modal de descarga; si ya estás al día, no interrumpe.</p>' +
      '<ul>' +
      '<li>Puedes buscar manualmente desde <strong>Ajustes → Buscar actualizaciones…</strong> o el menú nativo (Mac: R+; Windows: Aplicación). Esa búsqueda sí avisa si R+ ya está actualizado.</li>' +
      '<li><strong>Restaurar versión estable</strong>: en Ajustes → Aplicación, elige una versión anterior curada y confirma. R+ intenta instalarla como una actualización; si falla (p. ej. firma en Mac), abre el instalador correcto en GitHub. Tus datos locales no se borran.</li>' +
      '<li>Si la versión elegida está por debajo del mínimo soportado, R+ bloquea la restauración automática.</li>' +
      '<li>Al detectar una versión nueva instalada, R+ muestra una ventana de <strong>Novedades</strong> con los cambios relevantes.</li>' +
      '</ul>'
  },
  {
    id: 'atajos',
    title: 'Atajos de teclado',
    keywords: 'atajos shortcuts teclado ctrl cmd escape tab flechas censo paciente',
    html:
      '<p>Ahorra tiempo con estos atajos. Esta lista también se abre desde <strong>Ayuda (?)</strong> en la barra superior.</p>' +
      '<ul>' +
      '<li><strong>Ctrl/⌘ + ↩</strong>: Volver a Resumen (desde cualquier sitio, incluso con un campo o modal abierto)</li>' +
      '<li><strong>Ctrl/⌘ + 1</strong>: Paciente · <strong>2</strong>: Laboratorio · <strong>3</strong>: Manejo · <strong>4</strong>: Agenda. <strong>Repite el mismo número</strong> para ciclar subvistas: <strong>1</strong> Resumen→Clínico→Salida · <strong>2</strong> Labs→Tendencias→Cultivos · <strong>3</strong> Manejo↔Perfil · <strong>4</strong> semana actual</li>' +
      '<li><strong>Ctrl/⌘ + Shift + 3</strong>: Completa ↔ Nombre+Día (texto de egreso en Manejo actual)</li>' +
      '<li><strong>Ctrl/⌘ + [</strong> / <strong>]</strong>: Semana anterior / siguiente en Agenda</li>' +
      '<li><strong>Ctrl/⌘ + ,</strong>: Ajustes</li>' +
      '<li><strong>↓</strong> / <strong>↑</strong>: Paciente siguiente / anterior en el censo (no aplica al escribir en un campo)</li>' +
      '<li><strong>Ctrl/⌘ + N</strong>: Nuevo paciente</li>' +
      '<li><strong>Ctrl/⌘ + G</strong>: Modo Guardia · <strong>I</strong>: Interconsulta · <strong>S</strong>: Sala</li>' +
      '<li><strong>Ctrl/⌘ + E</strong>: Estado actual (en EA → Eventualidades en Sala) · <strong>T</strong>: Tendencias (en tendencias → Cultivos) · <strong>D</strong>: Datos del paciente · <strong>M</strong>: Manejo (cicla subvistas)</li>' +
      '<li><strong>Ctrl/⌘ + Shift + S</strong>: Guardar estado del paciente activo</li>' +
      '<li><strong>Ctrl/⌘ + /</strong>: Mostrar la hoja de atajos (también el botón del encabezado)</li>' +
      '<li><strong>Ctrl/⌘ + K</strong>: Ir a sección o paciente</li>' +
      '<li><strong>Ctrl/⌘ + Shift + P</strong>: Abrir/cerrar Mi Perfil</li>' +
      '<li><strong>Ctrl/⌘ + Shift + ,</strong>: Activa/desactiva <strong>sobrescribir</strong> en conflictos al importar archivos (sin preguntar)</li>' +
      '<li><strong>Esc</strong> o clic fuera — Cerrar ventana modal, menús o el centro de ayuda</li>' +
      '<li>Dentro del centro de ayuda: <strong>↓</strong> desde el buscador enfoca la lista; <strong>↑ / ↓</strong> navegan artículos.</li>' +
      '</ul>' +
      '<p style="font-size:13px;color:var(--text-muted);margin:12px 0 0;">Si cambias mucho de pestaña con el mouse, R+ puede sugerirte estos atajos tras varios clics (sin límite de tiempo); dejan de aparecer cuando empiezas a usarlos.</p>'
  },
  {
    id: 'privacidad',
    title: 'Privacidad de datos',
    keywords: 'privacidad datos locales electron userdata carpeta no subir nube sensibles',
    html:
      '<p>R+ guarda toda la información en el <strong>almacenamiento local</strong> de Electron en esta computadora. No envía pacientes ni notas a ningún servidor externo.</p>' +
      '<ul>' +
      '<li>En Ajustes, <strong>Abrir carpeta…</strong> muestra la ruta exacta del perfil de la app.</li>' +
      '<li>No compartas esa carpeta ni los archivos exportados si contienen información sensible sin cifrado.</li>' +
      '<li>Los <strong>archivos cifrados</strong> y las exportaciones pueden protegerse con una contraseña para intercambio seguro entre equipos.</li>' +
      '</ul>'
  }
].concat(A_CARGO_ARTICLES);

var helpCurrentArticleId = null;

function openQuickHelp(preselectId) {
  var el = document.getElementById('help-quick-backdrop');
  if (!el) return;
  el.classList.add('open');
  el.setAttribute('aria-hidden', 'false');
  closeSettingsDropdown();
  var input = document.getElementById('help-search-input');
  if (input) input.value = '';
  renderHelpArticles('');
  var pickId =
    preselectId && HELP_ARTICLES.some(function (a) { return a.id === preselectId; })
      ? preselectId
      : null;
  if (pickId) selectHelpArticle(pickId);
  else if (!helpCurrentArticleId || !HELP_ARTICLES.some(function(a){ return a.id === helpCurrentArticleId; })) {
    selectHelpArticle(HELP_ARTICLES[0].id);
  } else {
    selectHelpArticle(helpCurrentArticleId);
  }
  settingsHelpBridge.syncLearnHubContinueVisibility();
  setTimeout(function(){ if (input) input.focus(); }, 40);
}

export function closeQuickHelp() {
  var el = document.getElementById('help-quick-backdrop');
  if (!el) return;
  el.classList.remove('open');
  el.setAttribute('aria-hidden', 'true');
}

export function setFeatureHintsEnabledFromSettings(on) {
  void import('../../feature-hints.mjs').then(function (mod) {
    mod.setFeatureHintsEnabled(on);
    getSettingsHelpRuntime().showToast(on ? 'Pistas activadas.' : 'Pistas desactivadas.', 'success');
  });
}

export function resetFeatureHintsFromHelp() {
  void import('../../feature-hints.mjs').then(function (mod) {
    mod.resetFeatureHints();
    closeQuickHelp();
    getSettingsHelpRuntime().showToast('Pistas reiniciadas. Aparecerán otra vez junto a cada botón.', 'success');
  });
}

function onHelpSearchInput(value) {
  renderHelpArticles(value);
}

function onHelpSearchKeydown(e) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    var list = document.getElementById('help-articles-list');
    var first = list && list.querySelector('.help-article-item');
    if (first) first.focus();
  } else if (e.key === 'Enter') {
    var list2 = document.getElementById('help-articles-list');
    var first2 = list2 && list2.querySelector('.help-article-item');
    if (first2) {
      e.preventDefault();
      selectHelpArticle(first2.getAttribute('data-article-id'));
      first2.focus();
    }
  }
}

function onHelpListKeydown(e) {
  var target = e.target;
  if (!target || !target.classList || !target.classList.contains('help-article-item')) return;
  var items = Array.prototype.slice.call(document.querySelectorAll('#help-articles-list .help-article-item'));
  var idx = items.indexOf(target);
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    var next = items[Math.min(items.length - 1, idx + 1)];
    if (next) { next.focus(); selectHelpArticle(next.getAttribute('data-article-id')); }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (idx <= 0) {
      var input = document.getElementById('help-search-input');
      if (input) input.focus();
    } else {
      items[idx - 1].focus();
      selectHelpArticle(items[idx - 1].getAttribute('data-article-id'));
    }
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    selectHelpArticle(target.getAttribute('data-article-id'));
  } else if (e.key === 'Home') {
    e.preventDefault();
    if (items[0]) { items[0].focus(); selectHelpArticle(items[0].getAttribute('data-article-id')); }
  } else if (e.key === 'End') {
    e.preventDefault();
    var last = items[items.length - 1];
    if (last) { last.focus(); selectHelpArticle(last.getAttribute('data-article-id')); }
  }
}

/** Drawing lives in help-content-view.jsx, loaded once (started now so it is ready when help opens). */
var helpViewPromise = import('./help-content-view.jsx');
var helpShown = { filtered: [], q: '' };

function drawHelpListNow() {
  var list = document.getElementById('help-articles-list');
  if (!list) return;
  var shown = helpShown;
  helpViewPromise.then(function (view) {
    view.drawHelpList(list, { articles: shown.filtered, query: shown.q, currentId: helpCurrentArticleId, onSelect: selectHelpArticle });
  });
}

function renderHelpArticles(query) {
  var list = document.getElementById('help-articles-list');
  if (!list) return;
  var q = String(query || '').toLowerCase().trim();
  var filtered = HELP_ARTICLES.filter(function(a) {
    if (!q) return true;
    var haystack = (a.title + ' ' + a.keywords + ' ' + a.html.replace(/<[^>]+>/g, ' ')).toLowerCase();
    return haystack.indexOf(q) !== -1;
  });
  helpShown = { filtered: filtered, q: q };
  drawHelpListNow();
  if (filtered.length) list.setAttribute('role', 'listbox'); else list.removeAttribute('role');
  if (filtered.length === 0) return;
  if (helpCurrentArticleId && !filtered.some(function(a){ return a.id === helpCurrentArticleId; })) {
    selectHelpArticle(filtered[0].id);
  }
}

function selectHelpArticle(id) {
  var article = HELP_ARTICLES.find(function(a){ return a.id === id; });
  if (!article) return;
  helpCurrentArticleId = id;
  var contentEl = document.getElementById('help-article-content');
  if (contentEl) {
    helpViewPromise.then(function (view) { view.drawHelpArticle(contentEl, article); });
  }
  drawHelpListNow();
}

export { A_CARGO_ARTICLES, openQuickHelp, onHelpSearchInput, onHelpSearchKeydown, onHelpListKeydown };
