import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';

// Memory/JSON DB Fallback config
const MOCK_DB_FILE = path.join(process.cwd(), 'data_store.json');
export let dbType = 'mock'; // 'mongodb' or 'mock'

// In-memory data store structure
export let mockData = {
  users: [],
  listings: [],
  requests: [],
  notifications: []
};

// Helper: load mock data from JSON file if it exists
const loadMockData = () => {
  try {
    if (fs.existsSync(MOCK_DB_FILE)) {
      const fileContent = fs.readFileSync(MOCK_DB_FILE, 'utf-8');
      mockData = JSON.parse(fileContent);
    } else {
      saveMockData();
    }
  } catch (err) {
    console.error('Error loading mock data file, using fresh in-memory db:', err);
  }
};

// Helper: save mock data to JSON file
export const saveMockData = () => {
  try {
    fs.writeFileSync(MOCK_DB_FILE, JSON.stringify(mockData, null, 2), 'utf-8');
  } catch (err) {
    console.error('Failed to save mock data to file:', err);
  }
};

// Haversine formula to calculate distance in km
const getDistanceKm = (lat1, lon1, lat2, lon2) => {
  const R = 6371; // Earth's radius in km
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
};

// Connect Database
export const connectDB = async (mongoURI) => {
  if (!mongoURI) {
    console.log('⚠️ No MongoDB URI provided in environment. Falling back to local file-based database.');
    dbType = 'mock';
    loadMockData();
    return dbType;
  }

  try {
    await mongoose.connect(mongoURI, {
      serverSelectionTimeoutMS: 3000 // 3 seconds timeout
    });
    console.log('✅ Connected to MongoDB successfully.');
    dbType = 'mongodb';
  } catch (err) {
    console.log('❌ Failed to connect to MongoDB:', err.message);
    console.log('⚠️ Falling back to local file-based database.');
    dbType = 'mock';
    loadMockData();
  }
  return dbType;
};

export const getDBType = () => dbType;

// --- MONGOOSE SCHEMAS (Defined only if MongoDB is used) ---
const UserSchema = new mongoose.Schema({
  name: { type: String, required: true },
  email: { type: String, required: true, unique: true },
  passwordHash: { type: String, required: true },
  role: { type: String, enum: ['food_business', 'biomass_company'], required: true },
  contact: {
    phone: String,
    address: String
  },
  location: {
    type: { type: String, default: 'Point' },
    coordinates: [Number] // [lng, lat]
  }
}, { timestamps: true });

UserSchema.index({ location: '2dsphere' });
const MongoUser = mongoose.models.User || mongoose.model('User', UserSchema);

const ListingSchema = new mongoose.Schema({
  producer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  category: { type: String, required: true },
  weight: { type: Number, required: true },
  description: String,
  expiryTime: Date,
  location: {
    type: { type: String, default: 'Point' },
    coordinates: [Number] // [lng, lat]
  },
  status: { type: String, default: 'available' } // available, requested, scheduled, collected
}, { timestamps: true });

ListingSchema.index({ location: '2dsphere' });
const MongoListing = mongoose.models.Listing || mongoose.model('Listing', ListingSchema);

const RequestSchema = new mongoose.Schema({
  listing: { type: mongoose.Schema.Types.ObjectId, ref: 'Listing', required: true },
  consumer: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  scheduledTime: Date,
  status: { type: String, default: 'pending' }, // pending, accepted, declined, completed
  notes: String
}, { timestamps: true });
const MongoRequest = mongoose.models.Request || mongoose.model('Request', RequestSchema);

const NotificationSchema = new mongoose.Schema({
  recipient: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  read: { type: Boolean, default: false },
  type: String
}, { timestamps: true });
const MongoNotification = mongoose.models.Notification || mongoose.model('Notification', NotificationSchema);


// --- UNIFIED DATABASE OPERATIONS INTERFACE ---
export const db = {
  users: {
    create: async (data) => {
      if (dbType === 'mongodb') {
        const user = new MongoUser(data);
        await user.save();
        return user.toObject();
      } else {
        const id = 'user_' + Math.random().toString(36).substring(2, 9);
        const newUser = { _id: id, createdAt: new Date().toISOString(), ...data };
        mockData.users.push(newUser);
        saveMockData();
        return newUser;
      }
    },
    findByEmail: async (email) => {
      if (dbType === 'mongodb') {
        const user = await MongoUser.findOne({ email });
        return user ? user.toObject() : null;
      } else {
        return mockData.users.find(u => u.email === email) || null;
      }
    },
    findById: async (id) => {
      if (dbType === 'mongodb') {
        const user = await MongoUser.findById(id);
        return user ? user.toObject() : null;
      } else {
        return mockData.users.find(u => u._id === id) || null;
      }
    },
    update: async (id, updates) => {
      if (dbType === 'mongodb') {
        const user = await MongoUser.findByIdAndUpdate(id, updates, { new: true });
        return user ? user.toObject() : null;
      } else {
        const idx = mockData.users.findIndex(u => u._id === id);
        if (idx !== -1) {
          mockData.users[idx] = { ...mockData.users[idx], ...updates };
          saveMockData();
          return mockData.users[idx];
        }
        return null;
      }
    }
  },

  listings: {
    create: async (data) => {
      if (dbType === 'mongodb') {
        const listing = new MongoListing(data);
        await listing.save();
        return listing.toObject();
      } else {
        const id = 'list_' + Math.random().toString(36).substring(2, 9);
        const newListing = { _id: id, createdAt: new Date().toISOString(), ...data };
        mockData.listings.push(newListing);
        saveMockData();
        return newListing;
      }
    },
    findAll: async (filters = {}) => {
      if (dbType === 'mongodb') {
        let query = {};
        if (filters.status) query.status = filters.status;
        
        // Geospatial search query
        if (filters.lat && filters.lng && filters.radius) {
          const lat = parseFloat(filters.lat);
          const lng = parseFloat(filters.lng);
          const radiusMeters = parseFloat(filters.radius) * 1000;
          query.location = {
            $near: {
              $geometry: { type: 'Point', coordinates: [lng, lat] },
              $maxDistance: radiusMeters
            }
          };
        }
        
        const listings = await MongoListing.find(query).populate('producer', 'name contact');
        return listings.map(l => l.toObject());
      } else {
        let results = [...mockData.listings];
        if (filters.status) {
          results = results.filter(l => l.status === filters.status);
        }
        if (filters.lat && filters.lng && filters.radius) {
          const lat1 = parseFloat(filters.lat);
          const lon1 = parseFloat(filters.lng);
          const radiusKm = parseFloat(filters.radius);
          results = results.filter(l => {
            if (!l.location || !l.location.coordinates) return false;
            const [lon2, lat2] = l.location.coordinates;
            const dist = getDistanceKm(lat1, lon1, lat2, lon2);
            return dist <= radiusKm;
          });
        }
        
        // Populate producer details
        return results.map(l => {
          const producer = mockData.users.find(u => u._id === l.producer);
          return {
            ...l,
            producer: producer ? { _id: producer._id, name: producer.name, contact: producer.contact } : null
          };
        });
      }
    },
    findByProducer: async (producerId) => {
      if (dbType === 'mongodb') {
        const listings = await MongoListing.find({ producer: producerId });
        return listings.map(l => l.toObject());
      } else {
        return mockData.listings.filter(l => l.producer === producerId);
      }
    },
    findById: async (id) => {
      if (dbType === 'mongodb') {
        const listing = await MongoListing.findById(id).populate('producer', 'name contact');
        return listing ? listing.toObject() : null;
      } else {
        const l = mockData.listings.find(item => item._id === id);
        if (!l) return null;
        const producer = mockData.users.find(u => u._id === l.producer);
        return {
          ...l,
          producer: producer ? { _id: producer._id, name: producer.name, contact: producer.contact } : null
        };
      }
    },
    update: async (id, updates) => {
      if (dbType === 'mongodb') {
        const listing = await MongoListing.findByIdAndUpdate(id, updates, { new: true });
        return listing ? listing.toObject() : null;
      } else {
        const idx = mockData.listings.findIndex(l => l._id === id);
        if (idx !== -1) {
          mockData.listings[idx] = { ...mockData.listings[idx], ...updates };
          saveMockData();
          return mockData.listings[idx];
        }
        return null;
      }
    },
    delete: async (id) => {
      if (dbType === 'mongodb') {
        const listing = await MongoListing.findByIdAndDelete(id);
        return listing ? listing.toObject() : null;
      } else {
        const idx = mockData.listings.findIndex(l => l._id === id);
        if (idx !== -1) {
          const deleted = mockData.listings.splice(idx, 1)[0];
          saveMockData();
          return deleted;
        }
        return null;
      }
    }
  },

  requests: {
    create: async (data) => {
      if (dbType === 'mongodb') {
        const req = new MongoRequest(data);
        await req.save();
        return req.toObject();
      } else {
        const id = 'req_' + Math.random().toString(36).substring(2, 9);
        const newReq = { _id: id, createdAt: new Date().toISOString(), ...data };
        mockData.requests.push(newReq);
        saveMockData();
        return newReq;
      }
    },
    findById: async (id) => {
      if (dbType === 'mongodb') {
        const req = await MongoRequest.findById(id).populate('listing').populate('consumer', 'name contact');
        return req ? req.toObject() : null;
      } else {
        const r = mockData.requests.find(item => item._id === id);
        if (!r) return null;
        const listing = mockData.listings.find(l => l._id === r.listing);
        const consumer = mockData.users.find(u => u._id === r.consumer);
        return {
          ...r,
          listing,
          consumer: consumer ? { _id: consumer._id, name: consumer.name, contact: consumer.contact } : null
        };
      }
    },
    findForConsumer: async (consumerId) => {
      if (dbType === 'mongodb') {
        const reqs = await MongoRequest.find({ consumer: consumerId }).populate('listing');
        return reqs.map(r => r.toObject());
      } else {
        return mockData.requests
          .filter(r => r.consumer === consumerId)
          .map(r => {
            const listing = mockData.listings.find(l => l._id === r.listing);
            return { ...r, listing };
          });
      }
    },
    findForProducer: async (producerId) => {
      if (dbType === 'mongodb') {
        // Find requests where the listing belongs to this producer
        const listings = await MongoListing.find({ producer: producerId });
        const listingIds = listings.map(l => l._id);
        const reqs = await MongoRequest.find({ listing: { $in: listingIds } })
          .populate('listing')
          .populate('consumer', 'name contact');
        return reqs.map(r => r.toObject());
      } else {
        const myListingIds = mockData.listings
          .filter(l => l.producer === producerId)
          .map(l => l._id);
        return mockData.requests
          .filter(r => myListingIds.includes(r.listing))
          .map(r => {
            const listing = mockData.listings.find(l => l._id === r.listing);
            const consumer = mockData.users.find(u => u._id === r.consumer);
            return {
              ...r,
              listing,
              consumer: consumer ? { _id: consumer._id, name: consumer.name, contact: consumer.contact } : null
            };
          });
      }
    },
    update: async (id, updates) => {
      if (dbType === 'mongodb') {
        const req = await MongoRequest.findByIdAndUpdate(id, updates, { new: true });
        return req ? req.toObject() : null;
      } else {
        const idx = mockData.requests.findIndex(r => r._id === id);
        if (idx !== -1) {
          mockData.requests[idx] = { ...mockData.requests[idx], ...updates };
          saveMockData();
          return mockData.requests[idx];
        }
        return null;
      }
    }
  },

  notifications: {
    create: async (data) => {
      if (dbType === 'mongodb') {
        const notification = new MongoNotification(data);
        await notification.save();
        return notification.toObject();
      } else {
        const id = 'notif_' + Math.random().toString(36).substring(2, 9);
        const newNotif = { _id: id, createdAt: new Date().toISOString(), read: false, ...data };
        mockData.notifications.push(newNotif);
        saveMockData();
        return newNotif;
      }
    },
    findForUser: async (userId) => {
      if (dbType === 'mongodb') {
        const notifs = await MongoNotification.find({ recipient: userId }).sort({ createdAt: -1 });
        return notifs.map(n => n.toObject());
      } else {
        return mockData.notifications
          .filter(n => n.recipient === userId)
          .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
      }
    },
    markRead: async (id) => {
      if (dbType === 'mongodb') {
        await MongoNotification.findByIdAndUpdate(id, { read: true });
        return true;
      } else {
        const idx = mockData.notifications.findIndex(n => n._id === id);
        if (idx !== -1) {
          mockData.notifications[idx].read = true;
          saveMockData();
          return true;
        }
        return false;
      }
    }
  }
};
