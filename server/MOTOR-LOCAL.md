# Pruebas locales de selección musical

Desde la carpeta server, con Node 22 y las dependencias instaladas, compila antes de usar las herramientas.

```sh
npm run build
node --test tests/*.test.mjs artistMode.test.mjs
npm run qa:music -- audit
npm run qa:music -- simulate 100
```

La auditoría cuenta referencias anuales. La simulación usa datos ficticios sin red. Cada partida tiene diez rondas de tres canciones. Revisa duplicados dentro de la partida, artistas que vuelven antes de tres rondas y coincidencias con la partida anterior.

## Diagnóstico con metadatos reales

```sh
npm run qa:music -- genre colombiano 1 20 6
npm run qa:music -- genre rock 3 10 3
npm run qa:music -- artist "Queen|Shakira" 1 4
npm run qa:music -- year 2000 1 5 3
npm run qa:music -- decade 1980 1 3 4
```

Los argumentos son modo, selección, partidas en la misma sala, rondas y canciones por ronda. Usa dos selecciones entre comillas separadas por una barra vertical para Versus. En Año y Década se avanza un periodo por ronda. Los diagnósticos consultan metadatos y cabeceras, sin reproducir audio. No tienen ruta web.

- firstMs mide la preparación hasta la primera ronda. elapsedMs incluye todas las rondas seguidas sin escuchar ni votar.
- close cuenta repeticiones del artista principal antes de tres rondas. La separación es preferente y se relaja cuando escasean alternativas.
- overlaps compara con la partida anterior. La selección resta peso según las últimas cuatro partidas de esa sala. Al cerrar la sala se pierde la memoria.
- distribution muestra tramos de popularidad en Género y Década, y los grupos 1–10, 11–25, 26–50 y álbumes en Artista. Año sortea sin cuotas de popularidad.

## Regenerar listas anuales

```sh
npm run catalog:years -- 2000 2005 --refresh
npm run qa:music -- audit
node --test tests/years.test.mjs
```

Sin --refresh se omiten los años completos. El generador conserva como base ListasDeezer.csv y busca coincidencias en dos listas para los añadidos. Guarda referencias en data/years, sin modificar las playlists externas. Revisa las diferencias antes de aceptar una regeneración. El año identifica la lista de éxitos, que puede diferir de la fecha original de lanzamiento. La década de 2020 llega hasta 2025.

Para probar el juego solo en este equipo, compila también client sin VITE_SERVER_URL externo. En PowerShell desde server ejecuta lo siguiente.

```powershell
$env:LOCAL_ONLY='1'
$env:PORT='3037'
npm start
```
