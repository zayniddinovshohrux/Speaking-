import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

mongoose.set('strictQuery', true);
// NOTE: no global sanitizeFilter — it also neutralises the app's own $in/$lte
// operators. Injection safety comes from zod validation and never passing raw
// request objects into query filters (every filter is built field by field).

export async function connectDb(uri = env.MONGODB_URI) {
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
  logger.info({ db: mongoose.connection.name }, 'mongodb connected');
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}

export { mongoose };
