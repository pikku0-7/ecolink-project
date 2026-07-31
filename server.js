import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import { connectDB, getDBType } from './database.js';
import { initRoutes, activeSockets } from './routes.js';

dotenv.config();

const app = express();
const server = http.createServer(app);

// Enable CORS for frontend development
const corsOptions = {
  origin: '*', // In development, allow all origins
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true
};

app.use(cors(corsOptions));
app.use(express.json());

// Socket.io Server setup
const io = new Server(server, {
  cors: corsOptions
});

const JWT_SECRET = process.env.JWT_SECRET || 'ecolink-tycs-secret-key-2026';

// WebSocket connection handling
io.on('connection', (socket) => {
  console.log(`🔌 Client connected: ${socket.id}`);

  // Authenticate socket connection
  socket.on('authenticate', (token) => {
    try {
      if (!token) return;
      const decoded = jwt.verify(token, JWT_SECRET);
      
      // Map userId to socket.id
      activeSockets.set(decoded.id.toString(), socket.id);
      socket.userId = decoded.id;
      
      console.log(`👤 User authenticated on socket: ${decoded.id} (${socket.id})`);
      socket.emit('authenticated', { success: true });
    } catch (err) {
      console.log('❌ Socket authentication failed:', err.message);
      socket.emit('authenticated', { success: false, message: 'Invalid token' });
    }
  });

  socket.on('disconnect', () => {
    console.log(`🔌 Client disconnected: ${socket.id}`);
    if (socket.userId) {
      activeSockets.delete(socket.userId.toString());
      console.log(`👤 User socket mapping cleared for: ${socket.userId}`);
    }
  });
});

// Setup API routes
app.use('/api', initRoutes(io));

// Default root response showing server status and developer credits
app.get('/', (req, res) => {
  res.json({
    status: 'online',
    appName: 'EcoLink - Biodegradable Resource Management API',
    developer: 'Priyanka Das (TYCS)',
    databaseMode: getDBType(),
    time: new Date().toISOString()
  });
});

const PORT = process.env.PORT || 5000;
const MONGO_URI = process.env.MONGO_URI; // Can be left undefined for fallback memory DB

// Connect database and start server
const startServer = async () => {
  const dbMode = await connectDB(MONGO_URI);
  
  server.listen(PORT, () => {
    console.log(`====================================================`);
    console.log(`🚀 EcoLink Server running on http://localhost:${PORT}`);
    console.log(`📈 Running in [${dbMode.toUpperCase()}] database mode.`);
    console.log(`🎓 Developed by: Priyanka Das (TYCS)`);
    console.log(`====================================================`);
  });
};

startServer();
