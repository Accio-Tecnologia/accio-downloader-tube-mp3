const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { spawn, exec } = require('child_process');
const ffmpegPath = require('ffmpeg-static');
const ytdlpExec = require('yt-dlp-exec');

const app = express();
const PORT = process.env.PORT || 3000;
let downloadsDir = __dirname.includes('app.asar')
  ? path.join(os.homedir(), 'Music')
  : path.join(__dirname, 'downloads');

function ensureDownloadsDir() {
  if (!fs.existsSync(downloadsDir)) {
    fs.mkdirSync(downloadsDir, { recursive: true });
  }
}

function setDownloadsDir(newDir) {
  if (newDir) {
    downloadsDir = newDir;
    ensureDownloadsDir();
  }
}

function getDownloadsDir() {
  ensureDownloadsDir();
  return downloadsDir;
}

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Resolve caminhos que podem estar em app.asar.unpacked no Electron empacotado
function resolveUnpackedPath(filePath) {
  if (!filePath) return filePath;
  if (filePath.includes('app.asar') && !filePath.includes('app.asar.unpacked')) {
    const unpacked = filePath.replace('app.asar', 'app.asar.unpacked');
    if (fs.existsSync(unpacked)) return unpacked;
  }
  return filePath;
}

// Localiza o binário do yt-dlp (local do pacote ou global no PATH, ex: Docker)
function getYtDlpBinary() {
  const isWin = process.platform === 'win32';
  const binName = isWin ? 'yt-dlp.exe' : 'yt-dlp';
  const localBin = resolveUnpackedPath(
    path.join(__dirname, 'node_modules', 'yt-dlp-exec', 'bin', binName)
  );
  if (fs.existsSync(localBin)) {
    return localBin;
  }
  return 'yt-dlp';
}

// Localiza o binário do ffmpeg (ffmpeg-static local; se null, yt-dlp usa o ffmpeg do PATH do sistema)
function getFfmpegPath() {
  const resolved = resolveUnpackedPath(ffmpegPath);
  if (resolved && fs.existsSync(resolved)) {
    return resolved;
  }
  return null;
}

const ytdlp = ytdlpExec.create(getYtDlpBinary());

function isValidUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

// 1. Obter informações do vídeo
app.post('/api/info', async (req, res) => {
  const { url } = req.body || {};
  if (!url || !isValidUrl(url)) {
    return res.status(400).json({ error: 'Informe uma URL válida.' });
  }

  try {
    const info = await ytdlp(url, {
      dumpSingleJson: true,
      noPlaylist: true,
      noWarnings: true,
      skipDownload: true,
    });

    return res.json({
      title: info.title || 'Sem título',
      uploader: info.uploader || info.channel || 'Desconhecido',
      duration: info.duration || 0,
      duration_string: info.duration_string || '',
      thumbnail: info.thumbnail || '',
      webpage_url: info.webpage_url || url,
    });
  } catch (err) {
    console.error('Erro ao buscar informações:', err.message);
    return res.status(500).json({
      error: 'Não foi possível obter informações do vídeo. Verifique a URL e tente novamente.',
    });
  }
});

// 2. Baixar áudio em MP3 com progresso em tempo real (SSE)
app.get('/api/download', (req, res) => {
  const { url, quality = '192' } = req.query;

  if (!url || !isValidUrl(url)) {
    return res.status(400).json({ error: 'URL inválida.' });
  }

  const allowedQualities = ['128', '192', '320'];
  const bitrate = allowedQualities.includes(String(quality)) ? String(quality) : '192';

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const sendEvent = (event, data) => {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  };

  sendEvent('status', { message: 'Iniciando download...', percent: 0 });

  const ytDlpBin = getYtDlpBinary();
  const tempDir = path.join(os.tmpdir(), 'mp3-catcher-tmp');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const resolvedFfmpeg = getFfmpegPath();
  const args = [
    '--extract-audio',
    '--audio-format', 'mp3',
    '--audio-quality', `${bitrate}K`,
    '--embed-metadata',
    ...(resolvedFfmpeg ? ['--ffmpeg-location', resolvedFfmpeg] : []),
    '--no-playlist',
    '--windows-filenames',
    '--newline',
    '--no-warnings',
    '-P', `home:${getDownloadsDir()}`,
    '-P', `temp:${tempDir}`,
    '-o', '%(title)s.%(ext)s',
    '--print', 'after_move:FINAL_FILE:%(filepath)s',
    url,
  ];

  const child = spawn(ytDlpBin, args, { windowsHide: true });
  let finalFilePath = null;
  let stderrOutput = '';

  child.stdout.on('data', (chunk) => {
    const lines = chunk.toString('utf8').split(/\r?\n/);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      if (trimmed.startsWith('FINAL_FILE:')) {
        finalFilePath = trimmed.replace('FINAL_FILE:', '').trim();
        continue;
      }

      // Captura progresso do yt-dlp: [download]  45.2% of 3.45MiB at 1.23MiB/s ETA 00:02
      const progressMatch = trimmed.match(/\[download\]\s+([\d.]+)%(?:\s+of\s+\S+)?(?:\s+at\s+(\S+))?(?:\s+ETA\s+(\S+))?/i);
      if (progressMatch) {
        const percent = Math.min(100, parseFloat(progressMatch[1]) || 0);
        const speed = progressMatch[2] || '';
        const eta = progressMatch[3] || '';
        sendEvent('progress', {
          percent,
          speed,
          eta,
          message: `Baixando áudio... ${percent.toFixed(1)}%`,
        });
        continue;
      }

      if (trimmed.includes('[ExtractAudio]') || trimmed.includes('Destination:')) {
        sendEvent('status', {
          message: `Convertendo para MP3 (${bitrate} kbps)...`,
          percent: 99,
        });
      }
    }
  });

  child.stderr.on('data', (chunk) => {
    stderrOutput += chunk.toString('utf8');
  });

  child.on('error', (err) => {
    sendEvent('error', { message: `Erro ao executar yt-dlp: ${err.message}` });
    res.end();
  });

  child.on('close', (code) => {
    if (code === 0) {
      const filename = finalFilePath ? path.basename(finalFilePath) : null;
      sendEvent('done', {
        message: 'Download concluído com sucesso!',
        filename,
        quality: bitrate,
      });
    } else {
      console.error('yt-dlp stderr:', stderrOutput);
      sendEvent('error', {
        message: 'Falha ao baixar ou converter o áudio. Verifique se o vídeo está disponível.',
      });
    }
    res.end();
  });

  req.on('close', () => {
    if (!child.killed) {
      child.kill();
    }
  });
});

// 3. Listar arquivos MP3 baixados
app.get('/api/files', (req, res) => {
  try {
    const dir = getDownloadsDir();
    const entries = fs.readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith('.mp3'))
      .map((name) => {
        const fullPath = path.join(dir, name);
        const stats = fs.statSync(fullPath);
        return {
          name,
          size: stats.size,
          createdAt: stats.mtimeMs,
        };
      })
      .sort((a, b) => b.createdAt - a.createdAt);

    res.json({ files: entries, folder: dir });
  } catch (err) {
    res.status(500).json({ error: 'Erro ao listar arquivos.' });
  }
});

// 4. Baixar ou reproduzir arquivo MP3
app.get('/api/files/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.join(getDownloadsDir(), safeName);

  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'Arquivo não encontrado.' });
  }

  if (req.query.download === '1') {
    return res.download(fullPath, safeName);
  }
  return res.sendFile(fullPath);
});

// 5. Excluir arquivo MP3
app.delete('/api/files/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename);
  const fullPath = path.join(getDownloadsDir(), safeName);

  if (!fs.existsSync(fullPath)) {
    return res.status(404).json({ error: 'Arquivo não encontrado.' });
  }

  try {
    fs.unlinkSync(fullPath);
    return res.json({ ok: true });
  } catch (err) {
    return res.status(500).json({ error: 'Não foi possível excluir o arquivo.' });
  }
});

// 6. Abrir pasta de downloads no Windows Explorer (quando rodando fora do Docker)
app.post('/api/open-folder', (req, res) => {
  const isDocker = fs.existsSync('/.dockerenv');
  if (isDocker) {
    return res.json({
      ok: false,
      inDocker: true,
      message: 'Rodando no Docker: abra a pasta "downloads" dentro da pasta do projeto no seu computador, ou use o botão "Salvar" ao lado de cada áudio.',
    });
  }

  const dir = getDownloadsDir();
  const cmd = process.platform === 'win32'
    ? `explorer "${dir}"`
    : process.platform === 'darwin'
      ? `open "${dir}"`
      : `xdg-open "${dir}"`;

  exec(cmd, () => {});
  res.json({ ok: true, folder: dir });
});

function startServer(port = PORT) {
  return new Promise((resolve) => {
    const server = app.listen(port, '127.0.0.1', () => {
      const actualPort = server.address().port;
      console.log(`\n==================================================`);
      console.log(`  YouTube MP3 Downloader rodando em: http://localhost:${actualPort}`);
      console.log(`  Pasta de downloads: ${getDownloadsDir()}`);
      console.log(`==================================================\n`);
      resolve({ server, port: actualPort });
    });
  });
}

if (require.main === module) {
  startServer(PORT);
}

module.exports = { startServer, setDownloadsDir, getDownloadsDir };
