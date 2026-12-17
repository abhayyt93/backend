import mongoose from 'mongoose';
import dns from 'node:dns';

const connectDB = async () => {
  try {
    const conn = await mongoose.connect(process.env.MONGO_URI, {
      family: 4
    });
    console.log(`MongoDB Connected: ${conn.connection.host}`);
  } catch (error) {
    if (error?.message?.includes('querySrv ECONNREFUSED') || error?.code === 'ECONNREFUSED') {
      try {
        dns.setServers(['8.8.8.8', '1.1.1.1']);
        const conn = await mongoose.connect(process.env.MONGO_URI, {
          family: 4
        });
        console.log(`MongoDB Connected (via fallback DNS): ${conn.connection.host}`);
        return;
      } catch (retryError) {
        console.error(`Error connecting to MongoDB: ${retryError.message}`);
        process.exit(1);
      }
    }
    console.error(`Error connecting to MongoDB: ${error.message}`);
    process.exit(1);
  }
};

export default connectDB;
