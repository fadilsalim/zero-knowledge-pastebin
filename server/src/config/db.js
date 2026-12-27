import mongoose from 'mongoose';

export async function connectDB(uri) {
  if (!uri || typeof uri !== 'string') {
    throw new Error('MONGODB_URI environment variable is required to connect to MongoDB.');
  }

  await mongoose.connect(uri);
  return mongoose.connection;
}
