<p align="center">
  <img src="packages/core/public/icons/icon-192.png" width="112" alt="R+">
</p>

<h1 align="center">R+</h1>

<p align="center">
  Herramienta clínica de escritorio para generación de <b>notas de evolución</b>, <b>indicaciones médicas</b> y visualización de <b>laboratorios</b> con diagramas automáticos.
</p>

<p align="center">
  <a href="https://github.com/mausalas99/r-mas/releases/latest"><img src="https://img.shields.io/github/v/release/mausalas99/r-mas?label=versi%C3%B3n&color=0f766e" alt="Versión"></a>
  <img src="https://img.shields.io/badge/macOS%20%C2%B7%20Windows-555" alt="macOS · Windows">
  <a href="https://github.com/mausalas99/r-mas/releases/latest"><img src="https://img.shields.io/badge/descargar-instalador-0f766e" alt="Descargar"></a>
</p>

## Índice

- [Instalación](#instalación-mac-y-windows)
- [Historial de versiones](#historial-de-versiones)
- [Funcionalidades](#funcionalidades)
- [Requisitos](#requisitos)
- [Desarrollo](#desarrollo)
- [Architecture](#architecture)
- [Actualizaciones](#actualizaciones)

---

## Instalación (Mac y Windows)

Todo se descarga desde **[Releases — última versión](https://github.com/mausalas99/r-mas/releases/latest)**. No hace falta instalar Python ni Node: los instaladores ya incluyen todo lo necesario para generar los `.docx` (módulos nativos en `lib/doc-generators/`).

### Mac

1. Abre la página de *Releases* (enlace de arriba).
2. Descarga el `.dmg` según tu Mac:
   - **`R+-<versión>-arm64.dmg`** — Apple Silicon (M1, M2, M3, M4…).
   - **`R+-<versión>-x64.dmg`** — Mac con procesador Intel.
3. Abre el `.dmg`, arrastra **R+** a la carpeta **Aplicaciones** y abre la app desde allí.

> Si macOS dice que no se puede abrir porque el desarrollador no está identificado: clic derecho en **R+** → **Abrir** → confirmar **Abrir**.

### Windows

1. En la misma página de *Releases*, descarga **`R+-<versión>-x64.exe`**.
2. Ejecuta el instalador y sigue los pasos.

Instalación silenciosa (`/S`) y códigos de salida del instalador NSIS: [`docs/INSTALLER_EXIT_CODES.md`](docs/INSTALLER_EXIT_CODES.md).

> Si **SmartScreen** muestra una advertencia: **Más información** → **Ejecutar de todas formas**.

---

**Versión estable actual:** [8.6.6](https://github.com/mausalas99/r-mas/releases/tag/v8.6.6) — en *Releases* verás siempre el instalador más reciente con el número de versión en el nombre del archivo.

---

## R+ 8.6.6 (estable — release 8.6.6)

- **Equipos:** si fallaba el envío al editar un equipo, las demás computadoras se quedaban con la versión vieja. Ahora R+ lo envía solo.
- **Actualizar labs del equipo:** el aviso final dice cuántos pacientes quedaron por revisar.
- **Respaldos:** ya no incluyen la clave de administración de Equipos.

Notas: `docs/RELEASE_NOTES_8.6.6.txt`.

## R+ 8.6.5 (estable — release 8.6.5)

- **Usuarios:** una computadora ya no puede quedar con el usuario de otra persona al sincronizar.
- **Expediente y diagnósticos:** una computadora sin la clave de la sala ya no los borra. Si faltan, R+ los repone solo.
- **Confirmar laboratorios:** si R+ no guarda un pegado, dice qué expediente aparece en dos pacientes y qué hacer.
- **Pacientes:** la lista se ordena sola por cama. «Ordenar por cama» vuelve a ese orden después de arrastrar.
- **Torre HU:** las tarjetas y Datos muestran «Piso», «Cuarto» y «Cama» por separado.

Notas: `docs/RELEASE_NOTES_8.6.5.txt`.

## R+ 8.6.4 (estable — release 8.6.4)

- **Equipos:** guardar «Mi perfil» ya no te saca de tus equipos. Si quedaste sin equipo, pulsa «Unirme» en «Mi rotación».
- **Equipos:** si la sala rechaza un cambio por llegar tarde, R+ lo reenvía solo.
- **Conexión:** «Copiar informe técnico» siempre visible en «Herramientas de reparación».
- **Administración › Equipos:** «Última» cuenta computadoras en línea y muestra «Editando ahora».
- **Esta versión es obligatoria:** R+ pedirá actualizar para continuar.

Notas: `docs/RELEASE_NOTES_8.6.4.txt`.

## R+ 8.6.3 (estable — release 8.6.3)

- **PIN del servicio:** un solo PIN en Nube para todas las computadoras.
- **Equipos y cambio de mes:** la lista de equipos queda protegida en salas con llave, y el cambio de rotación por mes es más seguro.
- **Respaldos y pantallas:** copia diaria cifrada dentro de R+, confirmación al borrar en lote y pantallas más claras.

Notas: `docs/RELEASE_NOTES_8.6.3.txt`.

## R+ 8.6.2 (estable — release 8.6.2)

- **Filtros:** el filtro de Equipo ya acepta clics mientras Nube sincroniza.
- **Nube:** se recupera sola de una sala borrada o dejada en otro equipo.
- **Mi perfil:** sin sesión de Nube, ofrece «Entrar a Nube».

Notas: `docs/RELEASE_NOTES_8.6.2.txt`.

## R+ 8.6.1 (estable — release 8.6.1)

- **Labs:** el paciente nuevo de un pegado de labs entra al Equipo filtrado en la barra lateral.
- **Equipos:** sin límite de equipos por usuario; asignar ya no saca de otros equipos.

Notas: `docs/RELEASE_NOTES_8.6.1.txt`.

## R+ 8.6.0 (estable — release 8.6.0)

- **Labs:** el cloro en orina del comentario de muestra va a EU, no a ESC.

Notas: `docs/RELEASE_NOTES_8.6.0.txt`.

## R+ 8.5.9 (estable — release 8.5.9)

- **Torre HU:** pacientes agrupados por equipo, entrega en un toque.
- **Nube:** vuelve a entrar sola a la sala del mes.
- **Medicamentos:** el campo se vacía al cambiar de paciente.

Notas: `docs/RELEASE_NOTES_8.5.9.txt`.

## R+ 8.5.8 (estable — release 8.5.8)

- **Labs:** valor de la toma previa junto a cada resultado.
- **Labs:** interruptor «Copiar cálculos» para el texto copiado.
- **Cultivos:** tarjetas con ATB en Labs y Resumen.

Notas: `docs/RELEASE_NOTES_8.5.8.txt`.

## R+ 8.5.7 (estable — release 8.5.7)

- **Estado actual:** exploración neurológica con alerta, Glasgow, RASS, focalización y esferas.
- **Labs:** la vista por día ya no repite ni mezcla reportes.
- **Textos:** avisos más limpios, sin ✓.

Notas: `docs/RELEASE_NOTES_8.5.7.txt`.

## R+ 8.5.6 (estable — release 8.5.6)

- **Censo:** la orina (EGO) aparece en los labs de 3 días.
- **Labs:** se descartan los reportes duplicados del mismo día.
- **Equipos:** admin y R4 ven todos los equipos activos.
- **Diseño:** textos pequeños en 16 px, espaciado de 4 px y sin emojis.

Notas: `docs/RELEASE_NOTES_8.5.6.txt`.

## R+ 8.5.5 (estable — release 8.5.5)

- **Censo:** labs de 3 días en el PDF y en la tabla de Guardia.
- **Labs:** NEGATIVO, POSITIVO y TRAZAS se muestran bien.
- **Estado actual:** confirmar o descartar un medicamento propuesto, uno a la vez; rediseño visual.
- **Tablero paciente:** zonas marcadas muestran solo su primera línea.
- **Respaldos:** «Datos para análisis» exporta a Excel, una hoja por tipo de dato.
- **Formularios:** cuarto, cama y registro avanzan solos al completar el valor.

Notas: `docs/RELEASE_NOTES_8.5.5.txt`.

## R+ 8.5.4 (estable — release 8.5.4)

- **Cultivos:** CMI con CLSI M100; pista BLEE/AmpC; resistencia esperada; cultivos «sin revisar»; ⌘⇧C copia los del equipo.
- **Censo:** negrita solo en lo anormal; cultivos y signos en menos líneas.
- **Estado actual:** registro manual por pasos.
- **Nube:** arreglo de sincronización con labs pesados.

Notas: `docs/RELEASE_NOTES_8.5.4.txt`.

## R+ 8.5.3 (estable — release 8.5.3)

- **Nube:** ajustes del censo por usuario; pastilla «Sin sesión Nube»; arreglos de sincronización de labs y nombres.
- **iPad:** usuarios nuevos esperan aprobación del escritorio (pestaña Solicitudes en Admin).
- **Interfaz:** línea guía en Tendencias; signos vitales dudosos con ⚠; errores de paciente junto al campo; Deshacer al ocultar medicamentos.
- **Importar:** se quitó «Importar desde Drive».
- **Clínico:** cefoxitina positiva cuenta como MRSA; arreglos en recetas, signos vitales y censo.

Notas: `docs/RELEASE_NOTES_8.5.3.txt`.

## R+ 8.5.2 (estable — release 8.5.2)

- **Labs:** TP, TTP e INR corregidos se leen del reporte y entran a Tendencias.
- **Correcciones:** cambio de equipo entre dispositivos en Nube, insulina preprandial en la nota SOAP, y Tendencias que no cargaba tras un fallo.
- **Diseño:** pestañas, ventanas, interruptores y tarjetas de Tendencias se mueven con física de resorte; se respeta movimiento reducido.

Notas: `docs/RELEASE_NOTES_8.5.2.txt`.

## R+ 8.5.1 (estable — release 8.5.1)

- **Seguridad clínica:** la línea HD marca «¿INESTABLE?» con TA baja, FC anormal o vasopresor; el balance cuenta todos los egresos.
- **Protección de datos:** sesión de Nube cerrada con el llavero; una base cifrada antigua se respalda, no se borra; «Exportar copia» dice «sin cifrar».
- **Interno:** en salas cifradas el teléfono vuelve a abrir el tablero y mandar signos.
- **Nube:** los cambios ya no se rechazan por una hora del servidor mal calculada; un paciente agregado en otro equipo aparece tras reiniciar.
- **Interconsulta:** tarjetas con «Recibida» / «Respondida» y promedio de 7 días; los tiempos del teléfono llegan por Nube.
- **Estado actual:** el parser lee texto corrido (glucometrías, ingresos, egresos, evacuaciones, signos vitales).
- **Diseño:** pantallas principales con un solo estilo. Mi perfil se guarda al cambiarlo.
- **Sistema:** Electron 44.
- **Interconsulta:** pegar «SUGERENCIAS POR …» llena las Indicaciones del paciente.
- **Estado actual:** pastilla «Turno en curso» (cierra esta noche, se ve como hoy).
- **Interconsulta:** «Motivo de IC» en tarjetas; servicio solicitante obligatorio; Grupo + Seguimiento en un control.
- **Estado actual:** caja de velocidad (mcg/min) para norepinefrina.
- **Permisos:** «Nueva rotación» solo R4/admin; límite de intentos al código de admin; solo el dueño fija la primera llave de la sala.

Notas: `docs/RELEASE_NOTES_8.5.1.txt`.

## R+ 8.5.0 (estable — release 8.5.0)

- **Interconsulta:** pegar «SUGERENCIAS POR …» llena las Indicaciones del paciente.
- **Estado actual:** pastilla «Turno en curso» (cierra esta noche, se ve como hoy).
- **Interconsulta:** «Motivo de IC» en tarjetas; servicio solicitante obligatorio; Grupo + Seguimiento en un control.
- **Nube:** la nota se sincroniza tras pegar labs, «Enviar labs» y «Añadir a Tratamiento».
- **Velocidad:** cambio de paciente sin la espera de 120 ms.

Notas: `docs/RELEASE_NOTES_8.5.0.txt`.

## R+ 8.4.9 (estable — release 8.4.9)

- **Perfil:** salas UCI, PostQx y Subespecialidad para rotaciones fuera de MI.
- **Equipos:** aviso cuando pacientes quedan sin equipo por un equipo archivado.
- **Windows:** instalador «Instalar-R+-…» y acceso directo siempre.
- **Signos vitales:** solo se marcan los fuera de rango.
- **Móvil:** los cultivos se quedan en el teléfono.

Notas: `docs/RELEASE_NOTES_8.4.9.txt`.

## R+ 8.4.8 (estable — release 8.4.8)

- **Estado actual:** caja de velocidad (mcg/min) para norepinefrina.
- **Receta:** suero y fármaco se unen en una línea al pegar. El botón dice «Enviar a Estado Actual».
- **PDF:** las formas caben en una hoja.
- **Interconsultas:** el conteo del tablero de equipo es correcto.
- **Registro y gráficas:** T/A juntas con diagonal. Tomas de la misma hora en orden.

Notas: `docs/RELEASE_NOTES_8.4.8.txt`.

## R+ 8.4.7 (estable — release 8.4.7)

- **Nuevo (Mi perfil):** botones de Equipo bajo la Sala. Filtras por sala y te unes con un toque.
- **Nuevo (Equipos):** letra de ciclo A–D al editar un equipo.
- **Nuevo (Interconsultas):** ventana propia para completar el ingreso.
- **Nuevo (Nota e Indicaciones):** vista previa para imprimir, PDF y .docx.
- **Arreglado (Nube):** las copias de Anteriores ya no se pierden.
- **Arreglado (Sala):** una copia vieja en la nube ya no cambia tu sala.

Notas: `docs/RELEASE_NOTES_8.4.7.txt`.

## R+ 8.4.6 (estable — release 8.4.6)

- **Nuevo (Equipos):** un R2 cubre hasta 2 equipos de Sala, cada uno con su letra de guardia.
- **Nuevo (Ajustes):** interruptor «Pistas en pantalla» para activar o apagar los globos de ayuda.
- **Arreglado:** demo de interconsultas, gráfica de balance y lugar de los avisos.

Notas: `docs/RELEASE_NOTES_8.4.6.txt`.

## R+ 8.4.5 (estable — release 8.4.5)

- **Nuevo (Nube):** notas, interrogatorio e indicaciones se sincronizan entre equipos. Gana la edición más reciente.
- **Nuevo (Perfil):** Mi perfil incluye tu sala, rango y usuario en una sola pantalla. Cambiar de sala te pasa a su sala en Nube.
- **Nuevo (Interconsultas):** la barra de interconsulta usa pastillas para Servicio, Motivo, Seguimiento y Equipo.
- **Arreglado (Interconsultas):** avisos guiados mejor colocados, mejor contraste y bandeja estable.
- **Nuevo (iPad):** iPad usa el mismo diseño que la computadora y Resumen cabe sin desplazar.
- **Arreglado (Perfil):** cambiar tu @usuario en Mi perfil también lo actualiza en Nube.
- **Nuevo (Perfil):** R+ te guía a elegir sala al reiniciar la rotación.
- **Arreglado (Salas y equipos):** salir de una sala ya no se deshace solo, y salir de un equipo ya no te saca del nuevo.
- **Arreglado (Equipos):** un paciente sin equipo («Sin asignar») ahora se quita del equipo en todos los dispositivos.
- **Arreglado (Estado actual):** el DIA de la Solución Stanford avanza por fecha, y las sugerencias ventilatorias se actualizan al editar.
- **Arreglado (Tendencias):** gasométricos con coma decimal o «<» muestran su tarjeta.

Notas: `docs/RELEASE_NOTES_8.4.5.txt`.

## R+ 8.4.4 (estable — Laboratorio, Tendencias y Nube por paciente)

- **Laboratorio:** diseño nuevo, días anteriores del historial y lectura del PDF de Reumatología.
- **Tendencias:** panel de estudio a todo el ancho, con chips, pestañas de gráficas y tabla dinámica.
- **Nube:** más estable con muchos equipos: una fila por expediente, menos descargas repetidas y sin pérdida de eventualidades ni de monitoreo.

Notas: `docs/RELEASE_NOTES_8.4.4.txt`.

## R+ 8.4.3 (estable — release 8.4.3)

- **Nuevo:** barra superior con una sola pastilla para Paciente, Laboratorio, Manejo y Agenda; menú Ayuda (?) único.
- **Nuevo:** tacha medicamentos suspendidos en Datos › Censo.
- **Nuevo:** tarjetas de la lista en dos líneas; fijar, archivar y eliminar salen al pasar el cursor.
- **Nuevo:** Resumen con tendencias (rango de 24 h, valor anterior de labs), Medicamentos y Pendientes a todo lo ancho y cultivos en tarjetas; sin Eventualidades.
- **Nuevo:** Laboratorio muestra nombre y cama arriba, alterados primero, Pegar SOME / Actualizar labs en Resultados y Diagramas en una ventana.
- **Nuevo:** Manejo con muchos medicamentos se compacta y cabe sin desplazarte.
- **Nuevo:** pantallas de Nube, Admin, Ajustes (Mi perfil) y Equipos rediseñadas.
- **Arreglado:** sincronización con Nube de VPO, lista de problemas, perfil farmacológico y registros restaurados con «deshacer».
- **Arreglado:** Laboratorio mostraba labs del expediente anterior; un pegado de heces ensuciaba BH.
- **Arreglado:** bomba de insulina en «MEDICAMENTOS P3»; la copia de Estado actual ya no lleva el aviso de gaso venosa.
- **Problema conocido:** dos eventualidades simultáneas desde dos equipos pueden perder una; notas e indicaciones aún no van a Nube. Ambos en 8.4.4.

Notas: `docs/RELEASE_NOTES_8.4.3.txt`.

## R+ 8.4.2 (estable — release 8.4.2)

- **Importante:** tras actualizar, pega una vez la dirección del portal de laboratorio en Ajustes → Laboratorio. La app ya no la trae incluida.
- **Nuevo (labs):** si falta la dirección, R+ avisa y abre Ajustes en ese campo.
- **Arreglado (labs):** algunos reportes PDF del portal no se leían. Ya se leen bien.
- **Privacidad:** se quitaron datos institucionales del código y la documentación.

Notas: `docs/RELEASE_NOTES_8.4.2.txt`.

## R+ 8.4.1 (estable — release 8.4.1)

- **Arreglado (labs):** la fusión automática de labs del mismo día ya no mezcla dos tomas cuando comparten un analito con valores distintos.
- **Arreglado (labs):** un set de labs fusionado con varios reportes ya no pierde su hora guardada.
- **Arreglado:** el panel de electrolitos (ESC) ya no desaparece por completo cuando falta el sodio pero hay otros valores.
- **Nuevo:** telemetría anónima de actualización activada por defecto (solo versión, resultado y plataforma). Se puede desactivar en Ajustes.

Notas: `docs/RELEASE_NOTES_8.4.1.txt`.

## Historial de versiones

Notas de cada versión: [GitHub Releases](https://github.com/mausalas99/r-mas/releases) y `docs/RELEASE_NOTES_*.txt`.

---

## Funcionalidades

- **Laboratoriazo** — Interpreta resultados de laboratorio y genera diagramas visuales: Biometría Hemática, Coagulación, Diagrama de Gamble, Química Sanguínea, Gasometría y más. Historial por paciente y **tendencias** con mini-gráficas.
- **Expediente** — En vista Normal: **Paciente**, **Clínico**, **Resultados** y **Salida**. En **Sala**, **Clínico** incluye **Historia Clínica**, **Estado actual** y **Eventualidades**; en **Interconsulta**, Nota, Indicaciones y VPO. En **Modo Pase** el tablero de ronda sigue igual; al abrir un bloque entras al expediente con la misma organización de pestañas.
- **Historia Clínica (Sala)** — Ingreso institucional en 3 pasos, catálogos APP/AHF/IPAS, vista **Lectura** con texto compilado, ancla de laboratorios y sincronización en sala en vivo.
- **Eventualidades (Sala)** — Registro cronológico de hechos clínicos por día dentro de **Clínico**.
- **Estado Actual (Sala)** — Monitoreo estructurado en **Clínico → Estado actual**: medición, snapshot, balance hídrico, historial, tendencias y texto copiable; integración con medicamentos y sync Nube del turno.
- **Medicamentos** — Receta hospitalaria (TSV) en la pestaña **Manejo**, copia desde sistemas tipo SOME, volcado a nota / SOAP y copia al portapapeles.
- **Nota de Evolución** — Formulario estructurado que genera un archivo `.docx` listo para imprimir, con membrete y formato clínico. **Plantilla SOAP** integrada (Interconsulta). Formatos en blanco editables desde Mi Perfil (pestaña Nota).
- **Indicaciones médicas** — Generación de hoja de indicaciones en `.docx` con secciones configurables (Interconsulta). Formatos en blanco editables desde Mi Perfil (pestaña Indicaciones).
- **Valoración preoperatoria (VPO)** — Calculadora de riesgo, plantillas EKG/Rx, fármacos perioperatorios y texto copiable; **Interconsulta** en Clínico, **Sala** en Salida.
- **Listado de problemas** — Generación desde **Salida** (Sala).
- **Salida configurable** — Exportación clínica rápida del paciente actual en `.docx`, `.html` o `.txt` desde Nota/Indicaciones.
- **Auto-actualización** — La app detecta nuevas versiones automáticamente y se actualiza con un clic.
- **Búsqueda** — Pacientes en la barra lateral; **búsqueda unificada** (⌘/Ctrl+K) sobre notas e indicaciones.
- **Atajos** — **⌘/Ctrl+1** Laboratorio; **⌘/Ctrl+2** Expediente; **⌘/Ctrl+3** abre **Mi Perfil** en la barra lateral; **⌘/Ctrl+4** abre **Ajustes**.
- **Portabilidad** — Exporta / importa copia completa (JSON), **paciente único**, **rango de fechas** o **paquete sync** cifrado.

---

## Requisitos

- **Instalación desde el instalador oficial** (`.dmg` / `.exe`; instrucciones arriba en **Instalación**): no necesitas Python ni Node; los `.docx` se generan con módulos nativos en `lib/doc-generators/`.
- **Desarrollo desde el código fuente** (`npm start` / compilar tú mismo): **Node.js 22+** y `npm install`. La generación de **Nota**, **Indicaciones** y **Listado** usa el servidor Node (`lib/doc-generators/`). Python no forma parte del flujo de build ni de release.

Los documentos generados se guardan en tu carpeta **Descargas** por defecto. Puedes cambiar la carpeta de salida en **Ajustes** (icono ⚙ arriba a la derecha) → sección **Documentos y salida** → **Cambiar**. Allí también defines **Salida rápida** (`docx`, `html` o `txt`). **Respaldos**, **catálogo medicamentos (SOAP)**, **privacidad** y **actualizaciones** están en las demás secciones del mismo panel. En la barra lateral, **Mi Perfil** concentra médico tratante, plantillas por defecto y tutorial.

---

## Desarrollo

```bash
# Instalar dependencias
npm install

# Ensamblar index.html + bundle del renderer (requerido antes de start o release)
npm run build:ui

# Ejecutar en modo desarrollo (prestart regenera el bundle si hace falta)
npm start

# Publicar release: versión en package.json, docs/RELEASE_NOTES_X.Y.Z.txt, README, data/release-notes-highlights.mjs; luego:
npm run build:ui
npm run bundle:renderer:prod   # incluido en prebuild:mac/win; corre explícito si solo publicas
npm run release:publish -- --yes   # tests, commit, build Mac+Win, tag, GitHub release

# Solo revisar/actualizar empaquetado electron-builder:
npm run release:sync-pack

# Compilar para Mac (arm64 + x64). Con certificado de firma en el llavero, electron-builder firma automáticamente.
npm run build:mac

# Igual que build:mac (nombre explícito para releases firmados)
npm run build:mac:signed

# Mac sin firma de desarrollador (ad-hoc; útil en CI o pruebas locales)
npm run build:mac:unsigned

# Mac más rápido: solo arm64 (omitir universal / segunda arquitectura)
npm run build:mac:arm64-only
```

Para **notarizar** tras firmar, exporta en la misma terminal antes de `build:mac:signed`:

- `APPLE_ID` — Apple ID
- `APPLE_APP_SPECIFIC_PASSWORD` — contraseña específica de app
- `APPLE_TEAM_ID` — identificador del equipo (10 caracteres)
- `CSC_NAME` — opcional si hay más de un certificado. Solo el nombre, **sin** el prefijo `Developer ID Application:` (p. ej. `Mauricio Salas Garza (N78U9QC783)`). `release:publish` quita el prefijo si lo pegas entero.

Y en `package.json`, dentro de `build.mac`, añade `"notarize": true` (sin eso, el build firmado no pasa por notarización automática de electron-builder).

Firmar y notarizar **no acelera** el build: suele tardar más que un build sin notarizar. Para iterar más rápido en tu Mac Apple Silicon, `npm run build:mac:arm64-only` evita empaquetar la segunda arquitectura.

**Stack:** Electron 41 · electron-builder 26 · electron-updater 6 · Node doc generators (`lib/doc-generators/`) · Cloudflare Workers (Nube)

---

## Architecture

R+ is an Electron desktop app with a local SQLite clinical store (SQLCipher driver, but no key since 8.4.2 — rely on disk encryption), **Nube** turn sync (all clinical wards via `cloud/sync-worker`), and an esbuild-bundled renderer. LAN LiveSync and the ward HTTP host (`server.js` :3738) are gone. Offline = local DB only. Interno MIP, Equipos, and R+ Móvil run on Cloudflare. New UI work belongs in `public/js/features/*.mjs` — run `npm run build:ui` after edits; never hand-edit `public/js/chunks/` or `app.bundle.mjs`.

### Entry points

| Layer | File | Role |
|-------|------|------|
| Electron main | `main.js` | Window (`app://rplus`), auto-updater, IPC |
| Preload bridge | `preload.js` | `window.electronAPI` IPC surface |
| Renderer boot | `public/js/app.js` → `app-runtimes.mjs` | Feature registration via `windowHandlers` |
| Node shared logic | `lib/` | SQLCipher store (`lib/db/`), doc generators, entrega |
| Cloud sync | `cloud/sync-worker/` | Nube rooms, Interno MIP, R+ Móvil `/mobile/` |

Mapa completo: `docs/core/00-system-index.md` y `docs/core/04-directory-structure.md`.

---

## Actualizaciones

La app busca actualizaciones automáticamente al iniciar. También puedes verificar manualmente desde el menú **R+ → Buscar actualizaciones…** (Mac) o **Aplicación → Buscar actualizaciones…** (Windows).

En **macOS**, el instalador automático (Squirrel) solo acepta actualizaciones firmadas de forma compatible con la app ya instalada; el **identificador de paquete** (`appId`) debe mantenerse entre versiones. El nombre visible sigue siendo «R+»; el id interno no afecta el título de la ventana.

### Canal de actualizaciones (estable / pre-releases)

En **Ajustes → Aplicación y actualizaciones → Canal de actualizaciones** puedes elegir entre:

- **Estable** (predeterminado): solo recibes releases publicados oficialmente.
- **Pre-releases (borradores)**: además recibes borradores de GitHub (pre-releases). El modal solo muestra el distintivo **Pre-release** cuando la versión disponible en GitHub está marcada como pre-release (no por tener activado el canal en Ajustes). Puedes volver a Estable en cualquier momento.

El canal se guarda localmente (`rpc-settings.updateChannel`, valores internos `estable` o `beta`) y se sincroniza con `electron-updater` al iniciar la app vía IPC (`autoUpdater.allowPrerelease`).

### Telemetría anónima de actualización

- **Activada por defecto** desde 8.4.1. Se desactiva en **Ajustes → Aplicación y actualizaciones → Enviar telemetría anónima de actualización**.
- Cuando está activa, al completar una actualización (éxito o fallo) se envía un `POST` no bloqueante con exactamente `{ version, result, platform }`.
- **Nunca** se envían datos clínicos ni identificables del paciente, del usuario, de la red, ni del equipo.
- Los errores de red son silenciosos. Los datos llegan al Worker `rmas-update-feed` (`/telemetry`), que solo guarda esos tres campos, sin IP ni identificadores.

### Versión mínima soportada

Al iniciar, R+ intenta leer `min-version.json` desde el repositorio oficial (`main` branch) con el formato:

```json
{ "minVersion": "1.8.0", "message": "Por favor actualiza para continuar." }
```

Si la versión instalada es menor a `minVersion`, se muestra un modal **bloqueante no descartable** (no se puede cerrar con Escape ni haciendo clic fuera) con dos acciones: **Buscar actualización** (usa el autoupdater) y **Descargar desde GitHub** (abre Releases). Si el fetch falla o el archivo no existe, no se bloquea al usuario.

### Restaurar versión estable anterior (6.5.8+)

En **Ajustes → Aplicación y actualizaciones**, **Restaurar versión estable anterior** lista releases curadas en `stable-versions.json` (solo versiones **menores** que la instalada). R+ intenta descargar e instalar in-app; si falla (red, firma macOS), ofrece abrir el instalador correcto en GitHub. Tus datos en `userData` y la base clínica **no se borran**.

### Volver a una versión anterior (rollback manual)

Si prefieres instalar a mano o la versión no está en el catálogo curado, reinstala desde Releases siguiendo estos pasos.

**Antes de empezar (recomendado):**

- **Haz un respaldo** desde **Ajustes → Respaldo local → Exportar copia de seguridad…** (o **Exportar paciente actual / Exportar por rango** si solo quieres parte de los datos). Guarda el `.json` fuera de la carpeta de la app.
- Confirma la versión instalada actualmente en **Ajustes → Aplicación → Versión** por si necesitas regresar.

**Pasos:**

1. **Cierra R+ por completo** (en macOS, ⌘Q; no basta con cerrar la ventana).
2. Abre la página de [Releases](https://github.com/mausalas99/r-mas/releases) y localiza la versión a la que quieres volver (**no uses “Latest”**). Expande **Assets** y descarga el instalador adecuado:
   - **Mac Apple Silicon (M1/M2/M3/M4):** `R+-x.x.x-arm64.dmg`
   - **Mac Intel:** `R+-x.x.x-x64.dmg`
   - **Windows:** `R+-x.x.x-x64.exe`
3. Instala la versión descargada:
   - **Mac:** abre el `.dmg` y arrastra **R+** a **Aplicaciones**. Si macOS ofrece **Reemplazar**, acéptalo. Si aparece un aviso de firma inválida, elimina R+ desde `Aplicaciones` (a la Papelera) y vuelve a instalar desde el `.dmg` descargado.
   - **Windows:** ejecuta el `.exe` del instalador; por defecto sobrescribe la instalación actual.
4. Abre R+ y confirma la versión en **Ajustes → Aplicación → Versión**.
5. Si la auto-actualización vuelve a proponerte la versión nueva y aún no quieres actualizar, en macOS puedes **esperar 24h** (la app respeta el snooze por versión), o cambiar a canal **Estable** si estabas en **Pre-releases**.

**Datos locales y compatibilidad:**

- Tus datos (pacientes, notas, indicaciones, historial de labs, respaldos JSON, ajustes) están en el `userData` de Electron — abre la carpeta desde **Ajustes → Datos en esta computadora → Abrir carpeta…**. **No se borran** al reinstalar una versión anterior.
- Si una release documenta un **cambio de formato incompatible**, importa tu respaldo `.json` más reciente desde **Ajustes → Respaldo local → Importar copia de seguridad…** después de reinstalar la versión anterior.
- En macOS, `electron-updater` requiere misma firma y `appId` (`com.rmas.rplusclinical`) entre versiones. Si cambias manualmente entre una build firmada y otra ad-hoc, es normal que la auto-actualización falle: reinstala desde el `.dmg` para resolverlo.

---

**Autor:** Mauricio Salas
