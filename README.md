# MP3 Catcher

Aplicativo desktop e web para baixar e converter áudios de vídeos do YouTube (e outros sites suportados pelo `yt-dlp`) para o formato **MP3**, com interface simples, fila de downloads e acompanhamento de progresso em tempo real.

## Principais Funcionalidades

- **Pré-visualização do vídeo:** analise a URL antes de baixar para visualizar título, canal, duração e miniatura.
- **Seleção de qualidade MP3:** escolha entre **128 kbps**, **192 kbps** ou **320 kbps**, com metadados embutidos automaticamente no arquivo.
- **Fila de downloads em tempo real:** acompanhe porcentagem, velocidade de download, ETA e status de conversão via Server-Sent Events (SSE).
- **Monitoramento da área de transferência:** opção para detectar automaticamente links copiados e iniciar o download sem colar manualmente.
- **Gerenciamento de arquivos locais:** escolha e salve a pasta de destino, liste os MP3s baixados, reproduza ou salve os arquivos, abra a pasta no sistema operacional e exclua arquivos pela interface.
- **Múltiplos modos de execução:** aplicativo desktop com Electron (incluindo build portátil `.exe` para Windows), servidor web local com Node.js ou container Docker.

## Tecnologias

- **Desktop & Backend:** Electron, Node.js, Express
- **Extração e Conversão:** `yt-dlp` (`yt-dlp-exec`) e `FFmpeg` (`ffmpeg-static`)
- **Frontend:** HTML5, CSS3, JavaScript (SSE para progresso em tempo real)
- **Empacotamento & Deploy:** `electron-builder` (Windows portátil) e Docker / Docker Compose

## Pré-requisitos

- [Node.js](https://nodejs.org/) (v18 ou superior; v22 utilizada no container Docker)
- *(Opcional)* [Docker](https://www.docker.com/) e Docker Compose para execução em container

## Como Executar

### 1. Instalar dependências

```bash
npm install
```

### 2. Executar como aplicativo desktop (Electron)

```bash
npm start
```

> No Windows, você também pode iniciar clicando duas vezes em `iniciar.bat`.

### 3. Executar em modo Web local

```bash
npm run web
```

Acesse `http://localhost:3000` no navegador. Os arquivos serão salvos na pasta `downloads/`.

### 4. Executar com Docker

```bash
docker compose up --build -d
```

Acesse `http://localhost:3000`. Os arquivos baixados ficam disponíveis na pasta `./downloads` do host.

## Gerar Executável Portátil (Windows)

```bash
npm run build:exe
```

O executável portátil será gerado na pasta `dist/`.

## Estrutura do Projeto

```text
├── electron-main.js   # Processo principal do Electron e diálogos nativos
├── preload.js         # Ponte IPC segura entre Electron e interface web
├── server.js          # Servidor Express, rotas de API e integração com yt-dlp/ffmpeg
├── public/            # Interface web (HTML, CSS e JavaScript)
├── iniciar.bat        # Atalho para iniciar o app no Windows
├── Dockerfile         # Imagem Docker com Node.js 22, FFmpeg e yt-dlp
└── docker-compose.yml # Orquestração do container na porta 3000
```
