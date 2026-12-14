# Ixbalam Studio

Landing en español de El Salvador para presentar tres servicios, ClipForge y LexSV. La página se entrega terminada en `dist/`. El HTML, las hojas de estilo, el JavaScript y las fuentes se sirven desde el mismo origen. No hay dependencias que instalar ni una fase de compilación.

## Ejecutar en Windows, macOS o Linux

Desde la raíz del proyecto, usá Node.js 24 con las últimas actualizaciones. No hace falta ejecutar `npm install`.

```sh
node --test
node server.mjs
```

Abrí [http://127.0.0.1:8080](http://127.0.0.1:8080). Detené el servidor con Ctrl+C. También se pueden usar `npm test` y `npm start`. El servidor guarda los archivos en memoria al arrancar. Reinicialo después de cada cambio.

Por defecto el servidor usa `HOST=127.0.0.1` y `PORT=8080`. Si aparece `EADDRINUSE`, otro proceso ya usa ese puerto. Para probar en [http://127.0.0.1:8081](http://127.0.0.1:8081), elegí un puerto libre en la terminal donde vas a arrancar el servidor.

En PowerShell podés usar

```powershell
$env:PORT = '8081'
node server.mjs
```

En macOS o Linux podés ejecutar `PORT=8081 node server.mjs`. En un contenedor con un proxy HTTPS al frente se puede configurar `HOST=0.0.0.0` y asignar el puerto del entorno. El proceso de Node utiliza HTTP.

## Archivos principales

| Archivo o carpeta | Propósito |
| --- | --- |
| `dist/index.html` | Textos, navegación, metadatos, correo y WhatsApp |
| `dist/assets/studio.css` | Tipografía, color, portada y adaptación a pantallas pequeñas |
| `dist/assets/studio.js` | Menú, inclinación del jaguar y alternancia de imagen |
| `dist/assets/img/` | Logo, favicon, proyectos y jaguares en WebP y SVG |
| `dist/assets/fonts/` | Space Grotesk, Inter y DM Mono en WOFF2 junto con sus licencias OFL |
| `dist/_headers` | Reglas globales del servidor incluido y de alojamientos estáticos compatibles |
| `server.mjs` | Servidor opcional con módulos nativos de Node.js |
| `test/landing.test.mjs` | Pruebas de contenido, recursos, anclas, destinos y respuestas HTTP |
| `test/browser.test.mjs` | Pruebas de interacción y diseño adaptable en Chromium |

La maqueta local está en `referencia/Ixbalam-Diseno.pdf`. Las pruebas comparan el contenido con `test/texto-aprobado.txt`, que conserva el texto aprobado sin las instrucciones de trabajo. Mantené ambos archivos fuera del directorio público.

## Verificación local

`node --test` ejecuta las pruebas sin que tengás que arrancar el servidor antes. El primer grupo comprueba las cabeceras de la portada, los recursos y los errores, los métodos HTTP, las rutas privadas, los tipos MIME y las licencias. Para ejecutar solo ese grupo, usá `node --test test/landing.test.mjs`.

El segundo grupo usa Chrome, Chromium o Edge instalado en el equipo, con un perfil temporal y un puerto local libre. Si no encuentra el navegador en una ruta habitual, informa que omitió el grupo. Podés indicar la ruta al ejecutable en `CHROME_PATH` y repetir `node --test`. En PowerShell, por ejemplo, usá `$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'`.

Las pruebas revisan 320, 390, 785 y 1440 px de ancho. Comprueban el titular de tres líneas, la ausencia de desplazamiento horizontal, el menú con teclado y Escape, el desplazamiento del menú a 280 px de alto, la alternancia del jaguar, el movimiento reducido y la navegación sin JavaScript. El toque es simulado. Las pruebas leen los enlaces comerciales sin abrirlos ni enviar mensajes.

Para comparar el diseño, usá las páginas 3 y 4 del PDF a 1440 y 390 px, respectivamente. La página 2 muestra el menú móvil abierto. En la maqueta el contenido de escritorio mide 1264 px y los márgenes del móvil miden 22 px. El texto se adapta al tamaño de fuente del navegador.

## Comportamiento

- El botón de la portada lleva a Contacto. «Contanos tu proyecto» abre los dos canales mediante un elemento HTML nativo. El visitante elige si quiere abrir el correo o WhatsApp y decide cuándo enviar el mensaje.
- El enlace de correo usa `mailto:contacto_tecnico@ixbalam.studio?subject=Proyecto%20para%20Ixbalam%20Studio`. El número +503 7606 7956 apunta a `https://wa.me/50376067956`. Para actualizarlos, cambiá el destino y el texto de cada enlace, y ajustá los valores esperados en las pruebas.
- El jaguar de obsidiana se inclina levemente con el puntero. Hacé clic, tocá la imagen o usá Enter o Espacio con el foco en ella para alternar con el dibujo lineal. Es una ilustración con perspectiva CSS. Los archivos vectoriales independientes son `jaguar.svg` y `jaguar-lineal.svg`.
- Sin JavaScript quedan disponibles el contenido, los enlaces de navegación y el contacto. La preferencia de movimiento reducido desactiva la inclinación y las transiciones.

## Publicación bajo un dominio propio

1. Usá solo `dist/` como raíz pública en un alojamiento estático o ejecutá el servidor de Node detrás de un proxy HTTPS. Excluí de la raíz pública el código del servidor, las pruebas y el material de referencia.
2. Configurá la terminación HTTPS en el proveedor o proxy, con certificado, renovación y redirección de HTTP a HTTPS. Si el proveedor ignora `_headers`, trasladá sus reglas a la configuración de respuestas HTTP. Evitá políticas CSP duplicadas o incompatibles. La directiva [`frame-ancestors`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/frame-ancestors) debe llegar por cabecera HTTP.
3. Una vez garantizado el servicio continuo por HTTPS, verificá que el proveedor entregue `Strict-Transport-Security: max-age=31536000`. [HSTS](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Strict-Transport-Security) se aplica durante un año al host que envía la cabecera, sin `includeSubDomains` ni `preload`. Los navegadores ignoran esa cabecera cuando llega por HTTP local.
4. Confirmá en el navegador que el logo, las imágenes y las fuentes cargan, que el menú se cierra con Escape y que el correo y WhatsApp apuntan a los destinos esperados. El enlace de correo requiere una aplicación de correo configurada.

### Comprobación independiente del alojamiento

Cuando el dominio sirva esta versión, consultá las respuestas públicas. En Windows usá `curl.exe` en lugar de `curl`.

```sh
curl --head https://ixbalam.studio/
curl --head https://ixbalam.studio/assets/studio.css
curl --head https://ixbalam.studio/pagina-inexistente
```

Esperá dos respuestas 200 y una 404. Compará las ocho cabeceras de `dist/_headers` con cada respuesta. Revisá que el proveedor conserve la CSP completa, incluido `frame-ancestors 'none'`, y respete los tipos de HTML y CSS. Las pruebas locales no certifican la configuración del alojamiento.

## Controles y límites

El servidor solo entrega la portada y los recursos enumerados en `publicAssets` en `server.mjs`. Si agregás un recurso, incluí su ruta en esa lista y comprobá su tipo MIME. El servidor acepta GET y HEAD. Los métodos de escritura reciben 405. La CSP limita los recursos al mismo origen e impide formularios, conexiones de la página a APIs e inclusión en marcos mediante la cabecera HTTP. Además se establecen políticas de permisos, referencia, aislamiento de origen y tipo de contenido.

La aplicación no agrega cookies, rastreadores, píxeles, formularios, cuentas ni claves de API. El alojamiento puede mantener sus propios registros. Al elegir WhatsApp o el correo se aplican las condiciones del proveedor correspondiente.

Referencias técnicas de OWASP

- [Content Security Policy Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Content_Security_Policy_Cheat_Sheet.html)
- [HTTP Headers Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html)
