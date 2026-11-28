import mongoose from 'mongoose';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const normalizePhone = (rawPhone) => {
  if (!rawPhone) return null;
  let cleaned = String(rawPhone).replace(/[^\d]/g, '').trim();
  if (cleaned.length === 12 && cleaned.startsWith('91')) {
    cleaned = cleaned.slice(2);
  }
  if (/^[6-9]\d{9}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
};

async function syncUsersToLeads() {
  try {
    console.log('Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGO_URI, { family: 4 });
    console.log('Connected to MongoDB successfully.');

    const db = mongoose.connection.db;
    const usersCollection = db.collection('users');
    const leadsCollection = db.collection('leads');

    const users = await usersCollection.find({}).toArray();
    console.log(`Found ${users.length} total users in users collection.`);

    let insertedCount = 0;
    let skippedCount = 0;

    for (const u of users) {
      const name = (u.name || '').trim();
      const phone = normalizePhone(u.phoneNumber);

      if (!name || !phone) {
        skippedCount++;
        continue;
      }

      // Check if lead already exists
      const existing = await leadsCollection.findOne({ phoneNumber: phone });
      if (existing) {
        skippedCount++;
        continue;
      }

      await leadsCollection.insertOne({
        name: name,
        phoneNumber: phone,
        status: 'New',
        notes: 'Synced from registered user',
        ipAddress: '',
        createdAt: u.createdAt || new Date(),
        updatedAt: u.updatedAt || new Date()
      });

      insertedCount++;
    }

    console.log(`Sync completed! Inserted: ${insertedCount}, Skipped: ${skippedCount}`);
    const totalLeads = await leadsCollection.countDocuments();
    console.log(`Total leads in collection now: ${totalLeads}`);

    await mongoose.disconnect();
    process.exit(0);
  } catch (error) {
    console.error('Sync failed:', error.message);
    process.exit(1);
  }
}

syncUsersToLeads();
