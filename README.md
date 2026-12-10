# VT GIS — WebGIS

Mapa web de Santa Catarina com basemaps, limites municipais e camadas do CAR (Cadastro Ambiental Rural).

**Acesso online:** [https://vt-gis.github.io/VT-GIS/](https://vt-gis.github.io/VT-GIS/)

## Camadas

| Camada | Descrição |
|--------|-----------|
| Municípios SC | Limites municipais (GeoJSON otimizado) |
| CAR SC | Imóveis rurais, carregados por tiles conforme zoom e área visível (zoom 12+) |

## Uso local

1. Execute `iniciar.bat` (ou `python scripts/servidor.py`)
2. Abra [http://localhost:8080/index.html](http://localhost:8080/index.html)

## Reconstruir dados web

```bash
python scripts/build_municipios_web.py
python scripts/build_car_tiles.py
```

Os arquivos originais em `geojason/` não são enviados ao GitHub (são muito grandes). O site usa apenas `geojason/_web/`.

## GitHub Pages

Publicação automática a partir da branch `main` (pasta raiz do repositório).

## Módulo Ambiental

Na página do serviço, a seção **Ambiental** cruza o polígono do imóvel (desenhado, importado do levantamento ou lido do memorial da matrícula) com camadas oficiais:

| Fonte | Camadas | Acesso |
|-------|---------|--------|
| IMA/SC — GeoSEUC | UCs estaduais e municipais, zona de amortecimento, RPPN, corredores, hidrografia detalhada, nascentes, massas d'água, APP, áreas úmidas, preamar, embargos IMA, remanescentes, áreas prioritárias, risco | WMS direto; análise via proxy |
| IBAMA — PAMGIA | Embargos IBAMA/ICMBio, UCs (CNUC/MMA), quilombolas, assentamentos, sítios IPHAN, cavernas, mangues, biomas, florestas públicas, SIGEF, ANM | Direto |
| FUNAI | Terras indígenas | Direto |
| SFB — SICAR | Imóveis do CAR | Direto |

Também calcula a **APP** (Lei 12.651/2012: faixas de cursos d'água, nascentes e lagos) e gera **relatório** (imprimir/PDF) e **GeoJSON**.

O GeoServer do IMA não libera CORS: o `iniciar.bat` agora usa `scripts/servidor.py`, que serve o site e expõe `/proxy` apenas para os hosts oficiais. Para o site publicado, há um proxy opcional em `proxy/cloudflare-worker.js` (configure a URL em *Ambiental → Fontes e conexão*).
