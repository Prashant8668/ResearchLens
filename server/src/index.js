const path = require('path');
const dns = require('dns');
if (dns.setDefaultResultOrder) {
  dns.setDefaultResultOrder('ipv4first');
}
require('dotenv').config({ path: path.resolve(__dirname, '../.env') });
require('dotenv').config({ path: path.resolve(__dirname, '../../.env') });
require('dotenv').config();

const mongoose = require('mongoose');
const app = require('./app');

const PORT = process.env.PORT || 5000;

let mongoServer = null;
let server = null;

const connectDatabase = async () => {
  const mongoUri = (process.env.MONGODB_URI || '').trim();
  const isTestEnv = process.env.NODE_ENV === 'test';

  if (mongoUri) {
    await mongoose.connect(mongoUri, {
      serverSelectionTimeoutMS: 5000,
      maxPoolSize: 20,
    });
    const dbName = mongoose.connection.name || mongoose.connection.db?.databaseName || 'researchlens';
    console.log(`Connected to MongoDB (database: ${dbName})`);
    return { mode: 'mongodb', dbName };
  }

  if (isTestEnv) {
    const { MongoMemoryServer } = require('mongodb-memory-server');
    mongoServer = await MongoMemoryServer.create({ binary: { version: '7.0.14' } });
    const uri = mongoServer.getUri();
    await mongoose.connect(uri);
    console.log('Connected to in-memory MongoDB (test mode)');
    return { mode: 'memory-test', dbName: mongoose.connection.name };
  }

  throw new Error(
    'MONGODB_URI is required outside NODE_ENV=test. Configure MONGODB_URI in server/.env (e.g. mongodb://127.0.0.1:27017/researchlens).'
  );
};

const startServer = async () => {
  mongoose.connection.on('error', (err) => {
    console.error('[MongoDB] Connection error:', err.message);
  });

  mongoose.connection.on('disconnected', () => {
    console.warn('[MongoDB] Disconnected');
  });

  try {
    const aiService = require('./services/aiService');
    const aiConfigStatus = aiService.validateConfiguration();
    console.log(
      `[AI Config] primary=${aiConfigStatus.primaryProvider} (${aiConfigStatus.primaryModel}, configured=${aiConfigStatus.primaryConfigured}), fallback=${aiConfigStatus.fallbackProvider || 'none'} (${aiConfigStatus.fallbackModel || 'n/a'}, configured=${aiConfigStatus.fallbackConfigured}), summaryPrimary=${aiConfigStatus.summaryPrimaryProvider} (${aiConfigStatus.summaryPrimaryModel}, configured=${aiConfigStatus.summaryPrimaryConfigured}), summaryFallback=${aiConfigStatus.summaryFallbackProvider || 'none'} (${aiConfigStatus.summaryFallbackModel || 'n/a'}, configured=${aiConfigStatus.summaryFallbackConfigured}), timeoutMs=${aiConfigStatus.timeoutMs}, maxRetries=${aiConfigStatus.maxRetries}`
    );
    aiConfigStatus.warnings.forEach((w) => console.warn('[AI Config Warning]', w));
    aiConfigStatus.errors.forEach((e) => console.error('[AI Config Error]', e));

    await connectDatabase();

    server = app.listen(PORT, () => {
      console.log('Server is running on port ' + PORT);
    });

    server.on('error', (err) => {
      console.error('Server listen error:', err.message);
      process.exit(1);
    });

    const gracefulShutdown = async (signal) => {
      console.log(`[Server] Received ${signal}, closing HTTP server and MongoDB connection...`);
      try {
        if (server) {
          await new Promise((resolve) => server.close(resolve));
        }
        await mongoose.connection.close();
        if (mongoServer) {
          await mongoServer.stop();
        }
      } catch (err) {
        console.error('[Server] Shutdown error:', err.message);
      }
      process.exit(0);
    };

    process.once('SIGINT', () => gracefulShutdown('SIGINT'));
    process.once('SIGTERM', () => gracefulShutdown('SIGTERM'));
  } catch (err) {
    console.error('Fatal database/startup error:', err.message);
    process.exit(1);
  }
};

if (require.main === module) {
  startServer();
}

module.exports = { connectDatabase, startServer };
