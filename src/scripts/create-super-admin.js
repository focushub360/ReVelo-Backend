import dotenv from 'dotenv';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { User } from '../models/index.js';

dotenv.config({ path: new URL('../../.env', import.meta.url) });

const email = process.env.SUPER_ADMIN_EMAIL?.trim().toLowerCase();
const password = process.env.SUPER_ADMIN_PASSWORD;
const name = process.env.SUPER_ADMIN_NAME?.trim();

if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is required.');
if (!email) throw new Error('SUPER_ADMIN_EMAIL is required.');
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('SUPER_ADMIN_EMAIL must be a valid email address.');
if (!password || password.length < 8) throw new Error('SUPER_ADMIN_PASSWORD must be at least 8 characters.');
if (!name) throw new Error('SUPER_ADMIN_NAME is required.');

await mongoose.connect(process.env.MONGODB_URI);

const passwordHash = await bcrypt.hash(password, 12);
const user = await User.findOneAndUpdate(
  { email },
  {
    $set: {
      name,
      email,
      passwordHash,
      role: 'Super Admin',
      active: true,
      passwordChangeRequired: false,
    },
    $unset: {
      dealership: '',
      operationalProfile: '',
      partyType: '',
      party: '',
      inviteTokenHash: '',
      inviteExpiresAt: '',
    },
  },
  { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
);

console.log(`Super admin ready: ${user.email}`);
await mongoose.disconnect();
