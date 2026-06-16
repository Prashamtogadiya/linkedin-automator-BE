const mongoose = require('mongoose');

const connectDB = async () => {
  const mongoUri = process.env.MONGODB_URI;

  if (!mongoUri) {
    console.error('[DB] MONGODB_URI is not defined in environment variables.');
    process.exit(1);
  }

  try {
    const conn = await mongoose.connect(mongoUri);
    console.log(`[DB] MongoDB connected successfully: ${conn.connection.host}`);
  } catch (error) {
    if (error instanceof Error) {
      console.error(`[DB] MongoDB connection failed: ${error.message}`);
    } else {
      console.error('[DB] MongoDB connection failed with an unknown error.');
    }
    process.exit(1);
  }
};

module.exports = { connectDB };
