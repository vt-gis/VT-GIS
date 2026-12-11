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

## Login, dados e segurança (Supabase)

- **Login:** contas com e-mail e senha no Supabase Auth (senha mínima de 10 caracteres com letras e números; confirmação por e-mail; "Esqueci minha senha"). Nenhuma senha fica no código.
- **Banco:** projeto `vt-gis` (organização VIATERRA) na região **São Paulo (sa-east-1)**. Tabelas `user_data`, `user_kv` e `consents` com Row Level Security: cada usuário só lê e grava as próprias linhas. Estrutura em `supabase/schema.sql`.
- **Documentos:** bucket privado `documentos`, uma pasta por usuário, protegido por políticas de acesso.
- **Chave no código:** `js/cloud-config.js` tem apenas a chave *publishable* (pública por natureza). Nunca coloque a chave *secret* no site.
- **Cópia local:** o navegador mantém uma cópia para ficar rápido; toda alteração é enviada para a nuvem (indicador "Salvo na nuvem" no topo). Ao sair, a cópia local é apagada. Ao entrar com outra conta no mesmo navegador, os dados da conta anterior são removidos antes.
- **LGPD:** `privacidade.html` (rascunho — preencher CNPJ, endereço e encarregado; revisar com advogado). O aceite é registrado na tabela `consents`.
- **Backup extra:** Dashboard → Backup dos dados → Exportar (arquivo .json com tudo).

## Serviços: tipo, etapa e prazo

Cada serviço tem tipo de processo (Georreferenciamento, Retificação, Usucapião, REURB, Desmembramento, Licenciamento, Laudo), etapa (Orçamento → Contratado → Campo → Escritório → Protocolado → Exigências → Concluído), prazo e município (detectado pelo perímetro). A página `servicos.html` lista serviços e clientes com filtros e edição rápida de etapa e prazo.

## Módulo Registral & Fundiário

Seção **Registral** do serviço: dados da matrícula, comparação área registrada × medida (alerta acima de 5% → avaliar retificação), situação SIGEF/CAR (com consulta do CAR sobre o imóvel) e checklist documental por tipo de processo — itens são marcados automaticamente quando há documento anexado da categoria correspondente. A busca de parcelas certificadas (Dados → Áreas certificadas SIGEF) consulta o INCRA/SIGEF via PAMGIA e permite importar a parcela como perímetro.

## Módulo Urbanístico

Para Porto Belo, Bombinhas, Itapema e Tijucas: importe uma vez o mapa de zoneamento do município (SHP em .zip, KML/KMZ ou GeoJSON) e cadastre os parâmetros de cada zona (TO, CA, gabarito, recuos, permeabilidade, lote mínimo) — ou importe/exporte a tabela em CSV. Em cada serviço, o módulo identifica a zona do imóvel e estima o potencial construtivo.

## Laudo de Due Diligence

Em **Entregas → Laudo de Due Diligence**: consolida Registral, Ambiental e Urbanístico com semáforo verde/amarelo/vermelho. Abre pronto para imprimir/salvar em PDF ou pode ser baixado em HTML.
