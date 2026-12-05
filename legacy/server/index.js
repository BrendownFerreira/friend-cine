import express from 'express';
import { createServer } from 'http';
import { Server } from 'socket.io';
import path from 'path';
import fs from 'fs-extra';
import multer from 'multer';
import { v4 as uuidv4 } from 'uuid';
import { fileURLToPath, pathToFileURL } from 'url';
import os from 'os';
import { execFile } from 'child_process';
import dotenv from 'dotenv';
import helmet from 'helmet';

// Importar módulos personalizados
import { VideoConverter } from './video-converter.js';
import {
  uploadRateLimit,
  apiRateLimit,
  corsMiddleware,
  sanitizeInput,
  validateFileMiddleware,
  handleMulterError,
  securityLogger,
  securityHeaders,
  validateSocketData,
  chatRateLimiter
} from './middleware/security.js';
import logger, {
  logRequest,
  logSocketEvent,
  logUpload,
  logRoomActivity,
  logChatMessage,
  logError
} from '../src/utils/logger.js';

// Importações do novo sistema
import { UPLOAD_CONFIG, VIDEO_CONFIG } from '../src/utils/constants.js';
import { validateVideoFile, validateRoomId, validateUsername } from '../src/utils/validation.js';
import FileManager from './utils/file-manager.js';


// Carregar variáveis de ambiente
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const server = createServer(app);

// Configuração do CORS baseada em variáveis de ambiente.
// Em desenvolvimento (NODE_ENV !== 'production'), origens em rede privada
// (ex: http://192.168.0.144:3000) também são aceitas automaticamente —
// ver `isOriginAllowed` em middleware/security.js.
const allowedOrigins = process.env.ALLOWED_ORIGINS?.split(',').map(s => s.trim()).filter(Boolean) || [
  "http://localhost:3000",
  "http://127.0.0.1:3000",
  "http://0.0.0.0:3000"
];


// Sem opção `cors`: frontend e socket estão na mesma origem (mesma porta).
const io = new Server(server, {
  maxHttpBufferSize: 1e8 // 100MB para upload via socket
});

const PORT = process.env.PORT || 4000;

// Armazenamento para salas de cinema
const cinemaRooms = new Map();

// Inicializar conversor de vídeo
const videosDir = path.join(__dirname, '../public/videos');
const videoConverter = new VideoConverter(io);

// Configuração do multer para upload de vídeos
// Configuração melhorada do multer
const uploadDir = process.env.UPLOAD_PATH || path.join(__dirname, '../public/videos');

// Nome seguro e único: `${Date.now()}_nome_sem_acentos.ext` (o fileId do frontend vem do prefixo)
const nomeSeguro = (original) => `${Date.now()}_${original
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '') // Remover acentos
  .replace(/[^a-zA-Z0-9.-]/g, '_') // Apenas caracteres seguros
  .toLowerCase()}`;

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    fs.ensureDirSync(uploadDir);
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => cb(null, nomeSeguro(file.originalname))
});

const upload = multer({ 
  storage,
  limits: {
    fileSize: parseInt(process.env.MAX_FILE_SIZE) || UPLOAD_CONFIG.MAX_FILE_SIZE, // 5GB padrão (de UPLOAD_CONFIG)
    files: 1
  },
  fileFilter: (req, file, cb) => {
    const allowedTypes = /\.(mp4|webm|ogg|avi|mov|wmv|flv|mkv)$/i;
    if (allowedTypes.test(file.originalname)) {
      cb(null, true);
    } else {
      cb(new Error('Tipo de arquivo não suportado'), false);
    }
  }
});

// Middleware de segurança
app.set('trust proxy', 1); // Para rate limiting atrás de proxy
// CSP vem de securityHeaders; COOP/HSTS/Origin-Agent-Cluster só geram avisos em http na LAN.
app.use(helmet({ contentSecurityPolicy: false, crossOriginOpenerPolicy: false, originAgentCluster: false, strictTransportSecurity: false }));
app.use(securityHeaders); // Headers customizados
app.use(securityLogger); // Log de segurança
app.use(logRequest); // Log de requisições
app.use(express.json({ limit: '10mb' })); // Limite para JSON
app.use(sanitizeInput); // Sanitização de entrada
app.use(corsMiddleware(allowedOrigins)); // CORS configurável

// Servir arquivos estáticos com headers MIME corretos para vídeos
app.use('/videos', (req, res, next) => {
  const filePath = path.join(__dirname, '../public/videos', req.path);
  const ext = path.extname(req.path).toLowerCase();
  
  // Configurar MIME types corretos para vídeos
  const mimeTypes = {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.ogg': 'video/ogg',
    '.avi': 'video/x-msvideo',
    '.mov': 'video/quicktime',
    '.wmv': 'video/x-ms-wmv',
    '.flv': 'video/x-flv',
    '.mkv': 'video/x-matroska'
  };
  
  if (mimeTypes[ext]) {
    res.setHeader('Content-Type', mimeTypes[ext]);
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Headers', 'Range');
  }
  
  next();
});

app.use(express.static(path.join(__dirname, '../public')));

// Classe para gerenciar uma sala de cinema
class CinemaRoom {
  constructor(id, videoFile) {
    this.id = id;
    this.videoFile = videoFile;
    this.users = new Map();
    this.currentTime = 0;
    this.isPlaying = false;
    this.lastUpdate = Date.now();
    this.chatMessages = [];
  }

  addUser(socketId, username) {
    this.users.set(socketId, {
      id: socketId,
      username: username || `Usuário ${this.users.size + 1}`,
      joinedAt: Date.now()
    });
  }

  removeUser(socketId) {
    this.users.delete(socketId);
  }

  updatePlaybackState(currentTime, isPlaying) {
    this.currentTime = currentTime;
    this.isPlaying = isPlaying;
    this.lastUpdate = Date.now();
  }

  addChatMessage(username, message) {
    const chatMessage = {
      id: uuidv4(),
      username,
      message,
      timestamp: Date.now()
    };
    this.chatMessages.push(chatMessage);
    if (this.chatMessages.length > 100) {
      this.chatMessages.shift(); // Manter apenas as últimas 100 mensagens
    }
    return chatMessage;
  }

  getRoomState() {
    return {
      id: this.id,
      videoFile: this.videoFile,
      currentTime: this.currentTime,
      isPlaying: this.isPlaying,
      lastUpdate: this.lastUpdate,
      users: Array.from(this.users.values()),
      userCount: this.users.size,
      chatMessages: this.chatMessages.slice(-20) // Últimas 20 mensagens
    };
  }
}

// Middleware de rate limiting para rotas específicas
app.use('/api/upload', uploadRateLimit);
app.use('/api', apiRateLimit);

// Rota de health check melhorada
app.get('/api/health', (req, res) => {
  const healthInfo = {
    status: 'OK',
    message: 'Friend Cine Server funcionando!',
    timestamp: new Date().toISOString(),
    version: '1.0.0',
    environment: process.env.NODE_ENV || 'development',
    uptime: Math.floor(process.uptime()),
    memory: {
      used: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      total: Math.round(process.memoryUsage().heapTotal / 1024 / 1024)
    }
  };

  logger.info('Health check accessed', { ip: req.ip });
  res.json(healthInfo);
});

// Rota para status da fila de processamento
app.get('/api/processing/status', (req, res) => {
  try {
    const activeJobs = videoConverter.getProcessingStatus();
    
    // Retornar diretamente o array de jobs (compatível com frontend)
    res.json(activeJobs);
  } catch (error) {
    console.error('❌ Erro ao obter status de processamento:', error);
    res.status(500).json([]);
  }
});

// Rotas da API
app.get('/api/videos', async (req, res) => {
  try {
    const videosDir = path.join(__dirname, '../public/videos');
    const convertedDir = path.join(videosDir, 'converted');
    await fs.ensureDir(videosDir);
    await fs.ensureDir(convertedDir);
    
    const videos = [];
    
    // Listar arquivos originais na pasta principal
    const originalFiles = await fs.readdir(videosDir);
    const originalVideoFiles = originalFiles.filter(file => 
      /\.(mp4|webm|ogg|avi|mov|wmv|flv|mkv)$/i.test(file) && 
      !file.startsWith('.') && // Ignorar arquivos ocultos
      !/-[a-z]{3}\.mp4$/i.test(file) // versões por idioma (-por/-eng) são trocadas dentro da sala
    );

    for (const file of originalVideoFiles) {
      const filePath = path.join(videosDir, file);
      const stats = await fs.stat(filePath);
      
      videos.push({
        id: file,
        name: file.replace(/\.[^/.]+$/, ""), // Remove extensão
        url: `/videos/${file}`,
        size: stats.size,
        type: 'original',
        uploadDate: stats.mtime
      });
    }

    // Listar arquivos convertidos na pasta /converted/
    try {
      const convertedFiles = await fs.readdir(convertedDir);
      const convertedVideoFiles = convertedFiles.filter(file => 
        /\.(mp4|webm|ogg)$/i.test(file) && // Apenas formatos web otimizados
        !file.endsWith('.converting') // Excluir arquivos de lock
      );

      for (const file of convertedVideoFiles) {
        const filePath = path.join(convertedDir, file);
        const lockFile = filePath + '.converting';
        
        // Verificar se não existe arquivo de lock (conversão não está em andamento)
        if (!await fs.exists(lockFile)) {
          const stats = await fs.stat(filePath);
          
          // Verificar se o arquivo tem tamanho razoável (conversão completa)
          if (stats.size > 1024 * 1024) { // > 1MB
            videos.push({
              id: file,
              name: file.replace(/\.[^/.]+$/, ""),
              url: `/videos/converted/${file}`,
              size: stats.size,
              type: 'converted',
              isOptimized: true,
              uploadDate: stats.mtime
            });
          }
        }
      }
    } catch (convertedError) {
      console.log('📁 Pasta converted não existe ou está vazia');
    }

    // Ordenar por data de upload (mais recente primeiro)
    videos.sort((a, b) => new Date(b.uploadDate) - new Date(a.uploadDate));

    res.json(videos);
  } catch (error) {
    console.error('Erro ao listar vídeos:', error);
    res.status(500).json({ error: 'Erro ao listar vídeos' });
  }
});

app.post('/api/upload', upload.single('video'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'Nenhum arquivo enviado' });
    }

    console.log(`📁 Arquivo enviado: ${req.file.originalname}`);
    
    // Resposta inicial rápida para o cliente
    const initialResponse = {
      success: true,
      filename: req.file.filename,
      originalName: req.file.originalname,
      size: req.file.size,
      url: `/videos/${req.file.filename}`,
      isProcessing: true,
      message: 'Upload concluído. Processando vídeo para compatibilidade...'
    };

    res.json(initialResponse);

    // Processar arquivo em background
    try {
      console.log(`🔄 Iniciando processamento automático: ${req.file.originalname}`);
      
      // Preparar informações do upload para o processamento
      const uploadInfo = {
        fileId: path.parse(req.file.filename).name, // ID único baseado no nome do arquivo
        fileName: req.file.filename, // Nome do arquivo no servidor
        originalName: req.file.originalname,
        path: req.file.path,
        uploadedAt: Date.now(),
        size: req.file.size
      };

      const processedResult = await videoConverter.processVideo(uploadInfo);

      console.log(`✅ Processamento concluído para: ${req.file.originalname}`);
      console.log('📁 Arquivo master:', processedResult.master.fileName);
      console.log('🌐 Versões web:', Object.keys(processedResult.webVersions).join(', '));
      console.log('📸 Thumbnails:', Object.keys(processedResult.thumbnails).join(', '));

      // Aqui poderíamos notificar via WebSocket se necessário
      // io.emit('video-processed', { filename: req.file.filename, processedFiles });

    } catch (processingError) {
      console.error(`❌ Erro no processamento de ${req.file.originalname}:`, processingError);
      // Arquivo original ainda está disponível, mesmo se a conversão falhar
    }

  } catch (error) {
    console.error('Erro no upload:', error);
    res.status(500).json({ error: 'Erro no upload do arquivo' });
  }
});

// Rota para converter arquivo existente
app.post('/api/convert/:filename', async (req, res) => {
  try {
    const filename = req.params.filename;
    // Só nome de arquivo simples: impede apagar/mover fora da pasta de vídeos (../)
    if (!/^[\w.-]+\.(mp4|webm|ogg|avi|mov|wmv|flv|mkv)$/i.test(filename) || filename.includes('..')) {
      return res.status(400).json({ error: 'Nome de arquivo inválido' });
    }
    const filePath = path.join(videosDir, filename);
    
    if (!await fs.exists(filePath)) {
      return res.status(404).json({ error: 'Arquivo não encontrado' });
    }

    console.log(`🔄 Solicitação de conversão para: ${filename}`);
    
    // Preparar informações para reprocessamento
    const uploadInfo = {
      fileId: path.parse(filename).name,
      fileName: filename, // Nome do arquivo
      originalName: filename,
      path: filePath,
      uploadedAt: Date.now(),
      size: (await fs.stat(filePath)).size
    };

    const processedResult = await videoConverter.processVideo(uploadInfo);
    
    res.json({
      success: true,
      originalFile: filename,
      processedResult: processedResult,
      message: 'Conversão concluída'
    });
    
  } catch (error) {
    console.error('Erro na conversão:', error);
    res.status(500).json({ error: 'Erro na conversão do arquivo' });
  }
});

// Rota para deletar vídeo
app.delete('/api/videos/:filename', async (req, res) => {
  try {
    const filename = req.params.filename;
    // Só nome de arquivo simples: impede apagar/mover fora da pasta de vídeos (../)
    if (!/^[\w.-]+\.(mp4|webm|ogg|avi|mov|wmv|flv|mkv)$/i.test(filename) || filename.includes('..')) {
      return res.status(400).json({ error: 'Nome de arquivo inválido' });
    }
    const convertedDir = path.join(videosDir, 'converted');
    
    console.log(`🗑️ Solicitação de remoção: ${filename}`);
    
    let filePath;
    let isConverted = false;
    
    // Determinar se é arquivo original ou convertido
    const originalPath = path.join(videosDir, filename);
    const convertedPath = path.join(convertedDir, filename);
    
    if (await fs.exists(originalPath)) {
      filePath = originalPath;
      isConverted = false;
    } else if (await fs.exists(convertedPath)) {
      filePath = convertedPath;
      isConverted = true;
    } else {
      return res.status(404).json({ error: 'Arquivo não encontrado' });
    }

    // Fechar salas que usam este vídeo
    const roomsToClose = [];
    for (const [roomId, room] of cinemaRooms.entries()) {
      if (room.videoFile === filename || room.videoFile.includes(path.parse(filename).name)) {
        roomsToClose.push(roomId);
        // Notificar usuários da sala que ela será fechada
        io.to(roomId).emit('room-closed', { 
          message: 'A sala foi fechada porque o vídeo foi removido.' 
        });
      }
    }

    // Remover salas do mapa
    roomsToClose.forEach(roomId => {
      console.log(`🚪 Fechando sala: ${roomId} (vídeo removido)`);
      cinemaRooms.delete(roomId);
    });

    const baseName = path.parse(filename).name;
    const removedFiles = [];

    if (isConverted) {
      // Se removendo arquivo convertido, remover apenas ele
      await fs.remove(filePath);
      console.log(`✅ Arquivo convertido removido: ${filename}`);
      removedFiles.push(filename);
    } else {
      // Se removendo arquivo original, remover ele e todas as versões convertidas
      await fs.remove(filePath);
      console.log(`✅ Arquivo original removido: ${filename}`);
      removedFiles.push(filename);

      // Deletar versões convertidas relacionadas
      try {
        if (await fs.exists(convertedDir)) {
          const convertedFiles = await fs.readdir(convertedDir);
          
          for (const convertedFile of convertedFiles) {
            if (convertedFile.includes(baseName)) {
              const convertedFilePath = path.join(convertedDir, convertedFile);
              await fs.remove(convertedFilePath);
              console.log(`✅ Versão convertida removida: ${convertedFile}`);
              removedFiles.push(convertedFile);
            }
          }
        }
      } catch (error) {
        console.log('⚠️ Erro ao remover versões convertidas:', error.message);
      }
    }

    res.json({
      success: true,
      message: isConverted ? 
        'Arquivo convertido removido com sucesso' : 
        'Arquivo original e versões convertidas removidos com sucesso',
      removedFiles: removedFiles,
      closedRooms: roomsToClose.length,
      type: isConverted ? 'converted' : 'original'
    });
    
  } catch (error) {
    console.error('❌ Erro ao deletar vídeo:', error);
    res.status(500).json({ error: 'Erro ao deletar arquivo' });
  }
});

// Rota para obter status de processamento
app.get('/api/processing/status', (req, res) => {
  try {
    const status = videoConverter.getProcessingStatus();
    res.json(status);
  } catch (error) {
    console.error('Erro ao obter status de processamento:', error);
    res.status(500).json({ error: 'Erro interno do servidor' });
  }
});

app.get('/api/rooms', (req, res) => {
  const rooms = Array.from(cinemaRooms.values()).map(room => ({
    id: room.id,
    videoFile: room.videoFile,
    userCount: room.users.size,
    isPlaying: room.isPlaying
  }));
  res.json(rooms);
});

app.post('/api/rooms', (req, res) => {
  const { videoFile, roomName } = req.body;
  
  if (!videoFile) {
    return res.status(400).json({ error: 'Arquivo de vídeo é obrigatório' });
  }

  const roomId = roomName || `sala-${uuidv4()}`;
  const room = new CinemaRoom(roomId, videoFile);
  cinemaRooms.set(roomId, room);

  res.json({
    success: true,
    roomId: roomId,
    room: room.getRoomState()
  });
});

// Socket.io para sincronização em tempo real
io.on('connection', (socket) => {
  console.log(`Usuário conectado: ${socket.id}`);

  socket.on('join-room', (data) => {
    const { roomId, username } = data;
    const room = cinemaRooms.get(roomId);

    if (room) {
      socket.join(roomId);
      room.addUser(socket.id, username);
      
      // Enviar estado atual da sala para o usuário
      socket.emit('room-state', room.getRoomState());
      
      // Notificar outros usuários
      socket.to(roomId).emit('user-joined', {
        username: username || `Usuário ${room.users.size}`,
        userCount: room.users.size
      });

      console.log(`${username || socket.id} entrou na sala ${roomId}`);
    } else {
      socket.emit('error', { message: 'Sala não encontrada' });
    }
  });

  socket.on('video-action', (data) => {
    const { roomId, action, currentTime } = data;
    const room = cinemaRooms.get(roomId);

    if (room) {
      room.updatePlaybackState(currentTime, action === 'play');
      
      // Transmitir ação para todos os usuários da sala
      socket.to(roomId).emit('video-sync', {
        action,
        currentTime,
        timestamp: Date.now()
      });

      console.log(`Ação de vídeo na sala ${roomId}: ${action} em ${currentTime}s`);
    }
  });

  socket.on('seek-video', (data) => {
    const { roomId, currentTime } = data;
    const room = cinemaRooms.get(roomId);

    if (room) {
      room.updatePlaybackState(currentTime, room.isPlaying);
      
      socket.to(roomId).emit('video-seek', {
        currentTime,
        timestamp: Date.now()
      });

      console.log(`Usuário pulou para ${currentTime}s na sala ${roomId}`);
    }
  });

  socket.on('chat-message', (data) => {
    const { roomId, message } = data;
    const room = cinemaRooms.get(roomId);

    if (room && message.trim()) {
      const user = room.users.get(socket.id);
      if (user) {
        const chatMessage = room.addChatMessage(user.username, message.trim());
        
        // Transmitir mensagem para todos na sala
        io.to(roomId).emit('new-chat-message', chatMessage);
      }
    }
  });

  socket.on('disconnect', () => {
    console.log(`Usuário desconectado: ${socket.id}`);
    
    // Remover usuário de todas as salas
    for (const [roomId, room] of cinemaRooms) {
      if (room.users.has(socket.id)) {
        const user = room.users.get(socket.id);
        room.removeUser(socket.id);
        
        // Notificar outros usuários
        socket.to(roomId).emit('user-left', {
          username: user.username,
          userCount: room.users.size
        });

        // Remover sala se vazia
        if (room.users.size === 0) {
          cinemaRooms.delete(roomId);
          console.log(`Sala ${roomId} foi removida (vazia)`);
        }
        break;
      }
    }
  });
});

// Frontend Astro (build em dist/) montado no mesmo servidor: uma porta só.
const astroEntry = path.join(__dirname, '../dist/server/entry.mjs');
if (await fs.pathExists(astroEntry)) {
  const { handler } = await import(pathToFileURL(astroEntry).href);
  app.use(express.static(path.join(__dirname, '../dist/client')));
  app.use(handler);
} else {
  console.warn('⚠️ dist/ não encontrado: rode "npm run build" para servir o site nesta porta.');
}

// Pasta "importar/": filmes colados aqui entram na conversão sem passar pelo upload do navegador.
const pastaImportar = path.join(__dirname, '../importar');
const extensaoVideo = /\.(mp4|webm|ogg|avi|mov|wmv|flv|mkv)$/i;
let importando = false;

// Vídeo parado em storage/processing ao ligar = conversão interrompida (servidor fechado no meio).
// Volta para importar/ e é convertido de novo.
async function recuperarInterrompidos() {
  // No Windows o FFmpeg pode sobreviver ao fechar a janela e manter o arquivo travado:
  // encerra os que trabalham em storage\processing e cujo processo pai já morreu.
  if (process.platform === 'win32') {
    const script = "Get-CimInstance Win32_Process -Filter \"Name='ffmpeg.exe'\" | " +
      "Where-Object { $_.CommandLine -like '*storage\processing*' -and -not (Get-Process -Id $_.ParentProcessId -ErrorAction SilentlyContinue) } | " +
      "ForEach-Object { Stop-Process -Id $_.ProcessId -Force; $_.ProcessId }";
    const encerrados = await new Promise((resolve) =>
      execFile('powershell', ['-NoProfile', '-Command', script], (erro, saida) => resolve(erro ? '' : saida.trim())));
    if (encerrados) {
      console.log(`🧹 FFmpeg órfão encerrado (PID ${encerrados.split(/\s+/).join(', ')})`);
      await new Promise(r => setTimeout(r, 2000)); // Windows solta o arquivo logo depois
    }
  }
  const pastaProcessando = path.join(__dirname, '..', UPLOAD_CONFIG.PATHS.PROCESSING);
  if (!(await fs.pathExists(pastaProcessando))) return;
  await fs.ensureDir(pastaImportar);
  for (const nome of await fs.readdir(pastaProcessando)) {
    if (!extensaoVideo.test(nome)) continue;
    const destino = path.join(pastaImportar, nome.replace(/^\d+_/, ''));
    try {
      await fs.move(path.join(pastaProcessando, nome), destino);
      console.log(`♻️ Conversão interrompida volta para importar/: ${nome}`);
    } catch (erro) {
      console.error(`❌ Não foi possível recuperar ${nome}:`, erro.message);
    }
  }
}

async function importarPasta() {
  if (importando) return; // um de cada vez: a fila converte em sequência
  importando = true;
  try {
    await fs.ensureDir(pastaImportar);
    await fs.ensureDir(uploadDir);
    for (const nome of await fs.readdir(pastaImportar)) {
      if (!extensaoVideo.test(nome)) continue;
      const origem = path.join(pastaImportar, nome);
      // Arquivo ainda sendo colado: tamanho muda ou o Windows trava o move. Fica para a próxima rodada.
      const tamanho = (await fs.stat(origem)).size;
      await new Promise(r => setTimeout(r, 5000));
      if (!(await fs.pathExists(origem)) || (await fs.stat(origem)).size !== tamanho) continue;
      const fileName = nomeSeguro(nome);
      const destino = path.join(uploadDir, fileName);
      try {
        await fs.move(origem, destino);
      } catch {
        continue;
      }
      console.log(`📥 Importando da pasta: ${nome}`);
      try {
        await videoConverter.processVideo({
          fileId: path.parse(fileName).name,
          fileName,
          originalName: nome,
          path: destino,
          uploadedAt: Date.now(),
          size: tamanho
        });
        console.log(`✅ Importado e convertido: ${nome}`);
      } catch (erro) {
        console.error(`❌ Falha ao converter ${nome} (o original foi para public/videos):`, erro.message);
      }
    }
  } catch (erro) {
    console.error('❌ Erro ao ler a pasta importar/:', erro.message);
  } finally {
    importando = false;
  }
}

// Middleware global de tratamento de erros (deve ser registrado após as rotas)
app.use(handleMulterError);

server.listen(PORT, '0.0.0.0', () => {
  const ipsLan = Object.values(os.networkInterfaces()).flat()
    .filter(i => i && i.family === 'IPv4' && !i.internal)
    .map(i => i.address);
  console.log(`🎬 Friend Cine rodando na porta ${PORT}`);
  console.log(`📁 Pasta de vídeos: ${path.join(__dirname, '../public/videos')}`);
  console.log(`🏠 Neste PC:     http://localhost:${PORT}`);
  ipsLan.forEach(ip => console.log(`🌐 Na rede local: http://${ip}:${PORT}`));
  console.log(`📥 Filmes colados em ${pastaImportar} são convertidos automaticamente.`);
  console.log(`🚀 Pronto para receber conexões!`);
  // Espera o VideoConverter detectar FFmpeg/GPU antes da primeira importação
  setTimeout(() => recuperarInterrompidos().finally(importarPasta), 10000);
  setInterval(importarPasta, 60000);
});
