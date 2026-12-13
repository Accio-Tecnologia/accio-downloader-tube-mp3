const urlInput = document.getElementById('urlInput');
const fetchInfoBtn = document.getElementById('fetchInfoBtn');
const downloadBtn = document.getElementById('downloadBtn');
const selectFolderBtn = document.getElementById('selectFolderBtn');
const selectFolderLabel = document.getElementById('selectFolderLabel');

const autoClipboardToggle = document.getElementById('autoClipboardToggle');
const clipboardStatus = document.getElementById('clipboardStatus');

const videoPreview = document.getElementById('videoPreview');
const previewThumb = document.getElementById('previewThumb');
const previewTitle = document.getElementById('previewTitle');
const previewChannel = document.getElementById('previewChannel');
const previewDuration = document.getElementById('previewDuration');

const queueCard = document.getElementById('queueCard');
const queueList = document.getElementById('queueList');
const queueCount = document.getElementById('queueCount');
const clearQueueBtn = document.getElementById('clearQueueBtn');

const alertBox = document.getElementById('alertBox');
const filesList = document.getElementById('filesList');
const filesCount = document.getElementById('filesCount');
const clearFilesViewBtn = document.getElementById('clearFilesViewBtn');

const isDesktop = Boolean(window.electronAPI && window.electronAPI.isDesktop);
let selectedDirHandle = null;
let desktopFolderPath = '';

function getFolderDisplayName(fullPath) {
  if (!fullPath) return 'Escolher Pasta';
  const parts = fullPath.replace(/[\\/]+$/, '').split(/[\\/]/);
  return `Pasta: ${parts[parts.length - 1] || fullPath}`;
}

async function initDesktopFolder() {
  if (!isDesktop) return;
  try {
    desktopFolderPath = await window.electronAPI.getFolder();
    if (desktopFolderPath) {
      selectFolderLabel.textContent = getFolderDisplayName(desktopFolderPath);
      selectFolderBtn.title = `Salvando em: ${desktopFolderPath} (clique para alterar)`;
    }
  } catch {}
}

// Fila de downloads (permite adicionar várias URLs enquanto baixa)
const QUEUE_STORAGE_KEY = 'mp3_catcher_queue';
const MAX_CONCURRENT = 2;
let activeDownloads = 0;
let queueIdCounter = 1;
const queueItems = [];

function persistQueue() {
  try {
    const serializable = queueItems.map(({ eventSource, ...rest }) => rest);
    localStorage.setItem(QUEUE_STORAGE_KEY, JSON.stringify(serializable));
  } catch {}
}

function restoreQueue() {
  try {
    const raw = localStorage.getItem(QUEUE_STORAGE_KEY);
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (!Array.isArray(saved) || saved.length === 0) return;

    for (const item of saved) {
      const restored = {
        ...item,
        eventSource: null,
      };
      if (restored.status === 'downloading' || restored.status === 'queued') {
        restored.status = 'queued';
        restored.statusText = 'Na fila...';
        restored.percent = 0;
      }
      queueItems.push(restored);
      if (restored.id >= queueIdCounter) {
        queueIdCounter = restored.id + 1;
      }
    }

    renderQueue();
    processQueue();
  } catch {}
}

// Arquivos ocultados apenas da tela (não excluídos da pasta)
const HIDDEN_FILES_KEY = 'mp3_catcher_hidden_files';
let lastFetchedFiles = [];
const hiddenFiles = new Set(
  (() => {
    try {
      return JSON.parse(localStorage.getItem(HIDDEN_FILES_KEY) || '[]');
    } catch {
      return [];
    }
  })()
);

function persistHiddenFiles() {
  try {
    localStorage.setItem(HIDDEN_FILES_KEY, JSON.stringify([...hiddenFiles]));
  } catch {}
}

function clearFilesFromView() {
  for (const file of lastFetchedFiles) {
    hiddenFiles.add(file.name);
  }
  persistHiddenFiles();
  loadFiles();
}

function clearFinishedQueue() {
  for (let i = queueItems.length - 1; i >= 0; i--) {
    if (queueItems[i].status === 'done' || queueItems[i].status === 'error') {
      queueItems.splice(i, 1);
    }
  }
  renderQueue();
}

// Controle do monitor de área de transferência
let clipboardTimer = null;
const seenClipboardUrls = new Set();

function showAlert(message, type = 'success') {
  alertBox.textContent = message;
  alertBox.className = `alert ${type}`;
  alertBox.classList.remove('hidden');
}

function hideAlert() {
  alertBox.classList.add('hidden');
}

function getSelectedQuality() {
  const checked = document.querySelector('input[name="quality"]:checked');
  return checked ? checked.value : '192';
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let val = bytes;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i++;
  }
  return `${val.toFixed(1)} ${units[i]}`;
}

function isSupportedVideoUrl(text) {
  if (!text) return false;
  const trimmed = text.trim();
  try {
    const u = new URL(trimmed);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host.includes('youtube.com') ||
      host.includes('youtu.be') ||
      host.includes('soundcloud.com') ||
      host.includes('vimeo.com') ||
      host.includes('tiktok.com') ||
      host.includes('instagram.com') ||
      host.includes('facebook.com') ||
      host.includes('twitch.tv')
    );
  } catch {
    return false;
  }
}

async function chooseDownloadFolder() {
  if (isDesktop) {
    const chosen = await window.electronAPI.selectFolder();
    if (chosen) {
      desktopFolderPath = chosen;
      selectFolderLabel.textContent = getFolderDisplayName(chosen);
      selectFolderBtn.title = `Salvando em: ${chosen} (clique para alterar)`;
      showAlert(`Pasta definida: "${chosen}". Os downloads serão salvos diretamente nela.`, 'success');
      loadFiles();
    }
    return;
  }

  if (!window.showDirectoryPicker) {
    showAlert('Seu navegador não suporta seleção direta de pasta. Use Chrome ou Edge (os arquivos serão baixados na pasta padrão de Downloads).', 'error');
    return;
  }

  try {
    selectedDirHandle = await window.showDirectoryPicker({ mode: 'readwrite' });
    selectFolderLabel.textContent = `Pasta: ${selectedDirHandle.name}`;
    showAlert(`Pasta definida: "${selectedDirHandle.name}". Os próximos downloads serão salvos automaticamente nela.`, 'success');
  } catch (err) {
    if (err.name !== 'AbortError') {
      showAlert('Não foi possível selecionar a pasta.', 'error');
    }
  }
}

async function saveFileToSelectedFolder(filename) {
  // No App Desktop, o servidor já gravou o MP3 diretamente na pasta escolhida!
  if (isDesktop) {
    const folderName = desktopFolderPath
      ? desktopFolderPath.replace(/[\\/]+$/, '').split(/[\\/]/).pop()
      : 'Downloads';
    return `Salvo em "${folderName}/${filename}"`;
  }

  const fileUrl = `/api/files/${encodeURIComponent(filename)}`;

  if (selectedDirHandle) {
    try {
      const perm = await selectedDirHandle.requestPermission({ mode: 'readwrite' });
      if (perm === 'granted') {
        const response = await fetch(fileUrl);
        if (!response.ok) throw new Error('Falha ao obter o arquivo MP3.');

        const fileHandle = await selectedDirHandle.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        if (response.body && response.body.pipeTo) {
          await response.body.pipeTo(writable);
        } else {
          const blob = await response.blob();
          await writable.write(blob);
          await writable.close();
        }

        // Remove o arquivo temporário da pasta downloads do projeto após salvar na pasta escolhida
        try {
          await fetch(fileUrl, { method: 'DELETE' });
        } catch {}

        return `Salvo em "${selectedDirHandle.name}/${filename}"`;
      }
    } catch (err) {
      console.error('Erro ao salvar na pasta escolhida:', err);
    }
  }

  const a = document.createElement('a');
  a.href = `${fileUrl}?download=1`;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return `Salvo: ${filename}`;
}

async function fetchVideoInfo() {
  const url = urlInput.value.trim();
  if (!url) {
    showAlert('Cole uma URL de vídeo primeiro.', 'error');
    return;
  }

  hideAlert();
  fetchInfoBtn.disabled = true;
  fetchInfoBtn.textContent = 'Analisando...';

  try {
    const res = await fetch('/api/info', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url }),
    });
    const data = await res.json();

    if (!res.ok) {
      throw new Error(data.error || 'Erro ao analisar vídeo.');
    }

    previewThumb.src = data.thumbnail || '';
    previewTitle.textContent = data.title;
    previewChannel.textContent = data.uploader;
    previewDuration.textContent = data.duration_string ? `Duração: ${data.duration_string}` : '';
    videoPreview.classList.remove('hidden');
  } catch (err) {
    videoPreview.classList.add('hidden');
    showAlert(err.message, 'error');
  } finally {
    fetchInfoBtn.disabled = false;
    fetchInfoBtn.textContent = 'Analisar';
  }
}

function enqueueDownload(urlToDownload, qualityOverride) {
  const url = (urlToDownload || urlInput.value).trim();
  if (!url) {
    showAlert('Cole uma URL de vídeo primeiro.', 'error');
    return;
  }

  hideAlert();
  const quality = qualityOverride || getSelectedQuality();

  // Limpa a URL e o preview imediatamente para permitir colar novas URLs
  if (!urlToDownload) {
    urlInput.value = '';
    videoPreview.classList.add('hidden');
    urlInput.focus();
  }

  const item = {
    id: queueIdCounter++,
    url,
    quality,
    status: 'queued', // queued | downloading | done | error
    statusText: 'Na fila...',
    details: `${quality} kbps`,
    percent: 0,
    filename: null,
    eventSource: null,
  };

  queueItems.unshift(item);
  renderQueue();
  processQueue();
}

function processQueue() {
  while (activeDownloads < MAX_CONCURRENT) {
    const next = [...queueItems].reverse().find((i) => i.status === 'queued');
    if (!next) break;
    runQueueItem(next);
  }
}

function runQueueItem(item) {
  activeDownloads++;
  item.status = 'downloading';
  item.statusText = 'Conectando...';
  renderQueue();

  const endpoint = `/api/download?url=${encodeURIComponent(item.url)}&quality=${encodeURIComponent(item.quality)}`;
  const es = new EventSource(endpoint);
  item.eventSource = es;

  es.addEventListener('status', (e) => {
    const data = JSON.parse(e.data);
    item.statusText = data.message || 'Processando...';
    if (typeof data.percent === 'number') {
      item.percent = data.percent;
    }
    renderQueue();
  });

  es.addEventListener('progress', (e) => {
    const data = JSON.parse(e.data);
    item.statusText = data.message || 'Baixando...';
    const parts = [`${item.quality} kbps`];
    if (data.speed) parts.push(data.speed);
    if (data.eta) parts.push(`ETA ${data.eta}`);
    item.details = parts.join(' • ');
    item.percent = data.percent;
    renderQueue();
  });

  es.addEventListener('done', async (e) => {
    const data = JSON.parse(e.data);
    es.close();
    item.eventSource = null;
    item.percent = 100;
    item.statusText = 'Salvando arquivo...';
    renderQueue();

    if (data.filename) {
      item.filename = data.filename;
      hiddenFiles.delete(data.filename);
      persistHiddenFiles();
      item.statusText = await saveFileToSelectedFolder(data.filename);
    } else {
      item.statusText = 'Concluído!';
    }

    item.status = 'done';
    activeDownloads = Math.max(0, activeDownloads - 1);
    renderQueue();
    loadFiles();
    processQueue();
  });

  es.addEventListener('error', (e) => {
    let message = 'Erro ao baixar ou converter o áudio.';
    if (e.data) {
      try {
        const parsed = JSON.parse(e.data);
        if (parsed.message) message = parsed.message;
      } catch {}
    }
    es.close();
    item.eventSource = null;
    item.status = 'error';
    item.statusText = message;
    activeDownloads = Math.max(0, activeDownloads - 1);
    renderQueue();
    processQueue();
  });
}

function removeQueueItem(id) {
  const idx = queueItems.findIndex((i) => i.id === id);
  if (idx === -1) return;
  const item = queueItems[idx];
  if (item.eventSource) {
    item.eventSource.close();
    activeDownloads = Math.max(0, activeDownloads - 1);
  }
  queueItems.splice(idx, 1);
  renderQueue();
  processQueue();
}

function renderQueue() {
  persistQueue();

  if (queueItems.length === 0) {
    queueCard.classList.add('hidden');
    return;
  }

  queueCard.classList.remove('hidden');
  queueCount.textContent = `${queueItems.length} ${queueItems.length === 1 ? 'item' : 'itens'}`;
  queueList.innerHTML = '';

  for (const item of queueItems) {
    const el = document.createElement('div');
    el.className = `queue-item ${item.status}`;
    const label = item.filename || item.url;

    el.innerHTML = `
      <div class="queue-item-header">
        <div class="queue-item-title"></div>
        <button class="btn btn-outline btn-icon remove-q-btn" title="Remover da fila">✕</button>
      </div>
      <div class="queue-item-meta">
        <span class="q-status"></span>
        <span class="q-details"></span>
      </div>
      <div class="progress-track">
        <div class="progress-fill" style="width: ${item.percent}%"></div>
      </div>
    `;

    el.querySelector('.queue-item-title').textContent = label;
    el.querySelector('.q-status').textContent = item.statusText;
    el.querySelector('.q-details').textContent = item.details;
    el.querySelector('.remove-q-btn').addEventListener('click', () => removeQueueItem(item.id));

    queueList.appendChild(el);
  }
}

async function readClipboardText() {
  if (isDesktop) {
    return (await window.electronAPI.readClipboard()).trim();
  }
  if (navigator.clipboard && navigator.clipboard.readText) {
    return (await navigator.clipboard.readText()).trim();
  }
  return '';
}

// Monitoramento automático da área de transferência
async function checkClipboardAndDownload() {
  if (!autoClipboardToggle.checked) return;

  try {
    const text = await readClipboardText();
    if (!text || seenClipboardUrls.has(text)) return;

    if (isSupportedVideoUrl(text)) {
      seenClipboardUrls.add(text);
      enqueueDownload(text);
    }
  } catch {
    // No navegador, exige que a aba esteja focada
  }
}

async function toggleAutoClipboard() {
  if (autoClipboardToggle.checked) {
    if (!isDesktop && (!navigator.clipboard || !navigator.clipboard.readText)) {
      autoClipboardToggle.checked = false;
      showAlert('Seu navegador não permite leitura automática da área de transferência.', 'error');
      return;
    }

    try {
      const current = await readClipboardText();
      if (current) seenClipboardUrls.add(current);
    } catch {}

    clipboardStatus.classList.remove('hidden');
    clipboardTimer = setInterval(checkClipboardAndDownload, 1200);
    const tip = isDesktop
      ? 'Monitoramento ativado! Pode copiar links do YouTube mesmo com o app minimizado.'
      : 'Monitoramento ativado! Copie um link do YouTube e volte para esta janela para baixar automaticamente.';
    showAlert(tip, 'success');
  } else {
    clipboardStatus.classList.add('hidden');
    if (clipboardTimer) {
      clearInterval(clipboardTimer);
      clipboardTimer = null;
    }
  }
}

async function loadFiles() {
  try {
    const res = await fetch('/api/files');
    const data = await res.json();
    const allFiles = data.files || [];
    lastFetchedFiles = allFiles;
    const files = allFiles.filter((f) => !hiddenFiles.has(f.name));

    filesCount.textContent = `${files.length} ${files.length === 1 ? 'arquivo' : 'arquivos'}`;

    if (files.length === 0) {
      filesList.innerHTML = '<p class="empty-state">Nenhum arquivo MP3 baixado ainda.</p>';
      return;
    }

    filesList.innerHTML = '';
    for (const file of files) {
      const item = document.createElement('div');
      item.className = 'file-item';

      const encoded = encodeURIComponent(file.name);
      const dateStr = new Date(file.createdAt).toLocaleString('pt-BR');

      item.innerHTML = `
        <div class="file-top">
          <div class="file-info">
            <div class="file-name"></div>
            <div class="file-meta">${formatBytes(file.size)} • ${dateStr}</div>
          </div>
          <div class="file-actions">
            <a class="btn btn-outline btn-icon" href="/api/files/${encoded}?download=1" download>Salvar</a>
            <button class="btn btn-danger btn-icon delete-btn" data-name="">Excluir</button>
          </div>
        </div>
        <audio controls preload="none" src="/api/files/${encoded}"></audio>
      `;

      item.querySelector('.file-name').textContent = file.name;
      const delBtn = item.querySelector('.delete-btn');
      delBtn.dataset.name = file.name;
      delBtn.addEventListener('click', () => deleteFile(file.name));

      filesList.appendChild(item);
    }
  } catch (err) {
    console.error('Erro ao carregar arquivos:', err);
  }
}

async function deleteFile(filename) {
  if (!confirm(`Deseja excluir "${filename}"?`)) return;
  try {
    const res = await fetch(`/api/files/${encodeURIComponent(filename)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      loadFiles();
    }
  } catch (err) {
    showAlert('Erro ao excluir o arquivo.', 'error');
  }
}

fetchInfoBtn.addEventListener('click', fetchVideoInfo);
downloadBtn.addEventListener('click', () => enqueueDownload());
selectFolderBtn.addEventListener('click', chooseDownloadFolder);
clearFilesViewBtn.addEventListener('click', clearFilesFromView);
clearQueueBtn.addEventListener('click', clearFinishedQueue);
autoClipboardToggle.addEventListener('change', toggleAutoClipboard);
window.addEventListener('focus', checkClipboardAndDownload);

urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    enqueueDownload();
  }
});

initDesktopFolder();
restoreQueue();
loadFiles();
