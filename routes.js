import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { db, dbType, mockData, saveMockData } from './database.js';

const resetCodes = new Map();

const router = express.Router();
const JWT_SECRET = process.env.JWT_SECRET || 'ecolink-tycs-secret-key-2026';

// Global map to store active socket connections: userId -> socket
export const activeSockets = new Map();

// Helper to push notifications (both DB and WebSockets)
export const createAndSendNotification = async (recipientId, title, message, type, io) => {
  try {
    // 1. Save notification to Database
    const notif = await db.notifications.create({
      recipient: recipientId,
      title,
      message,
      type
    });

    // 2. Emit real-time WebSocket if user is online
    const socketId = activeSockets.get(recipientId.toString());
    if (socketId && io) {
      io.to(socketId).emit('notification', notif);
      console.log(`📡 Real-time notification sent to user ${recipientId}`);
    }
  } catch (err) {
    console.error('Error sending notification:', err);
  }
};

// --- AUTH MIDDLEWARE ---
export const authenticateToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1]; // Bearer TOKEN

  if (!token) {
    return res.status(401).json({ message: 'Authentication token required' });
  }

  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = await db.users.findById(decoded.id);
    if (!user) {
      return res.status(404).json({ message: 'User no longer exists' });
    }
    req.user = user;
    next();
  } catch (err) {
    return res.status(403).json({ message: 'Invalid or expired token' });
  }
};

export const initRoutes = (io) => {
  // --- AUTH ROUTES ---

  // Register
  router.post('/auth/register', async (req, res) => {
    try {
      const { name, email, password, role, phone, address, coordinates } = req.body;

      if (!name || !email || !password || !role) {
        return res.status(400).json({ message: 'Missing required fields' });
      }

      // Check if user exists
      const existingUser = await db.users.findByEmail(email);
      if (existingUser) {
        return res.status(400).json({ message: 'Email already registered' });
      }

      // Hash password
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(password, salt);

      // GeoJSON Location parsing [lng, lat]
      let location = { type: 'Point', coordinates: [0, 0] };
      if (coordinates && Array.isArray(coordinates) && coordinates.length === 2) {
        location.coordinates = [parseFloat(coordinates[0]), parseFloat(coordinates[1])];
      }

      const user = await db.users.create({
        name,
        email,
        passwordHash,
        role,
        contact: { phone, address },
        location
      });

      // Sign JWT
      const token = jwt.sign({ id: user._id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });

      res.status(201).json({
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          contact: user.contact,
          location: user.location
        }
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Server error during registration' });
    }
  });

  // Login
  router.post('/auth/login', async (req, res) => {
    try {
      const { email, password } = req.body;

      if (!email || !password) {
        return res.status(400).json({ message: 'Please provide email and password' });
      }

      const user = await db.users.findByEmail(email);
      if (!user) {
        return res.status(400).json({ message: 'Invalid credentials' });
      }

      const isMatch = await bcrypt.compare(password, user.passwordHash);
      if (!isMatch) {
        return res.status(400).json({ message: 'Invalid credentials' });
      }

      const token = jwt.sign({ id: user._id, role: user.role }, JWT_SECRET, { expiresIn: '7d' });

      res.json({
        token,
        user: {
          id: user._id,
          name: user.name,
          email: user.email,
          role: user.role,
          contact: user.contact,
          location: user.location
        }
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Server error during login' });
    }
  });

  // Forgot Password (Generate Code)
  router.post('/auth/forgot-password', async (req, res) => {
    try {
      const { email } = req.body;
      if (!email) {
        return res.status(400).json({ message: 'Email address is required' });
      }

      const user = await db.users.findByEmail(email);
      if (!user) {
        return res.status(404).json({ message: 'No registered account found with this email' });
      }

      // Generate 6-digit random code
      const code = Math.floor(100000 + Math.random() * 900000).toString();
      resetCodes.set(email, {
        code,
        expiresAt: Date.now() + 10 * 60 * 1000 // 10 minutes expiry
      });

      console.log(`🔑 Reset Code for ${email}: ${code}`);

      // We send it back in response for easy offline demonstration
      res.json({ 
        message: 'Password reset code generated.',
        demoCode: code 
      });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Server error during forgot password request' });
    }
  });

  // Reset Password (Verify Code & Update)
  router.post('/auth/reset-password', async (req, res) => {
    try {
      const { email, code, newPassword } = req.body;

      if (!email || !code || !newPassword) {
        return res.status(400).json({ message: 'All fields are required' });
      }

      const record = resetCodes.get(email);
      if (!record) {
        return res.status(400).json({ message: 'No active password reset request found' });
      }

      if (record.code !== code) {
        return res.status(400).json({ message: 'Invalid verification code' });
      }

      if (Date.now() > record.expiresAt) {
        resetCodes.delete(email);
        return res.status(400).json({ message: 'Verification code has expired' });
      }

      const user = await db.users.findByEmail(email);
      if (!user) {
        return res.status(404).json({ message: 'User not found' });
      }

      // Hash new password
      const salt = await bcrypt.genSalt(10);
      const passwordHash = await bcrypt.hash(newPassword, salt);

      // Save to database
      await db.users.update(user._id, { passwordHash });

      // Clean up code
      resetCodes.delete(email);

      res.json({ message: 'Password has been reset successfully' });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Server error during password reset' });
    }
  });

  // Get Me
  router.get('/auth/me', authenticateToken, (req, res) => {
    res.json({
      id: req.user._id,
      name: req.user.name,
      email: req.user.email,
      role: req.user.role,
      contact: req.user.contact,
      location: req.user.location
    });
  });


  // --- WASTE LISTINGS ROUTES ---

  // Create Waste Listing (Food Business only)
  router.post('/listings', authenticateToken, async (req, res) => {
    try {
      if (req.user.role !== 'food_business') {
        return res.status(403).json({ message: 'Only Food Businesses can log waste resources' });
      }

      const { category, weight, description, expiryHours } = req.body;

      if (!category || !weight) {
        return res.status(400).json({ message: 'Category and weight are required' });
      }

      // Calculate expiry date
      const expiryTime = new Date();
      expiryTime.setHours(expiryTime.getHours() + parseFloat(expiryHours || 24));

      const listing = await db.listings.create({
        producer: req.user._id,
        category,
        weight: parseFloat(weight),
        description,
        expiryTime: expiryTime.toISOString(),
        location: req.user.location,
        status: 'available'
      });

      // Broadcast to nearby Biomass companies in real-time
      // Simply emit to all biomass companies online
      for (const [userId, socketId] of activeSockets.entries()) {
        try {
          const userObj = await db.users.findById(userId);
          if (userObj && userObj.role === 'biomass_company') {
            await createAndSendNotification(
              userId,
              '🌱 New Resource Available!',
              `A food business nearby has logged ${weight} kg of ${category.replace('_', ' ')}.`,
              'new_listing',
              io
            );
          }
        } catch (e) {
          console.error(e);
        }
      }

      res.status(201).json(listing);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to create listing' });
    }
  });

  // Get Geolocated listings (Biomass Companies can supply query params lat, lng, radius)
  router.get('/listings', authenticateToken, async (req, res) => {
    try {
      const { lat, lng, radius } = req.query;
      const listings = await db.listings.findAll({
        status: 'available',
        lat,
        lng,
        radius
      });
      res.json(listings);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to load listings' });
    }
  });

  // Get My Listings (Food Business own listings)
  router.get('/listings/my-listings', authenticateToken, async (req, res) => {
    try {
      if (req.user.role !== 'food_business') {
        return res.status(403).json({ message: 'Only Food Businesses have logged listings' });
      }
      const listings = await db.listings.findByProducer(req.user._id);
      res.json(listings);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to retrieve your listings' });
    }
  });

  // Delete Waste Listing (Food Business producer only)
  router.delete('/listings/:id', authenticateToken, async (req, res) => {
    try {
      const listingId = req.params.id;
      const listing = await db.listings.findById(listingId);

      if (!listing) {
        return res.status(404).json({ message: 'Listing not found' });
      }

      // Check owner
      const producerId = listing.producer._id || listing.producer;
      if (producerId.toString() !== req.user._id.toString()) {
        return res.status(403).json({ message: 'Unauthorized action' });
      }

      // Delete the listing
      await db.listings.delete(listingId);

      // Clean up mockData/MongoRequest requests for this listing
      if (dbType === 'mongodb') {
        // MongoRequest check
        await mongoose.model('Request').deleteMany({ listing: listingId });
      } else {
        mockData.requests = mockData.requests.filter(r => {
          const lId = r.listing._id || r.listing;
          return lId !== listingId;
        });
        saveMockData();
      }

      res.json({ message: 'Listing deleted successfully' });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to delete listing' });
    }
  });


  // --- PICKUP REQUESTS ROUTES ---

  // Create Request (Biomass Company only)
  router.post('/requests', authenticateToken, async (req, res) => {
    try {
      if (req.user.role !== 'biomass_company') {
        return res.status(403).json({ message: 'Only Biomass Companies can request pickups' });
      }

      const { listingId, scheduledTime, notes } = req.body;

      if (!listingId) {
        return res.status(400).json({ message: 'Listing ID is required' });
      }

      const listing = await db.listings.findById(listingId);
      if (!listing) {
        return res.status(404).json({ message: 'Listing not found' });
      }

      if (listing.status !== 'available') {
        return res.status(400).json({ message: 'Listing is no longer available' });
      }

      // Create Request
      const request = await db.requests.create({
        listing: listingId,
        consumer: req.user._id,
        scheduledTime: scheduledTime ? new Date(scheduledTime).toISOString() : new Date().toISOString(),
        status: 'pending',
        notes
      });

      // Update Listing Status
      await db.listings.update(listingId, { status: 'requested' });

      // Notify the Food Business
      const producerId = listing.producer._id || listing.producer;
      await createAndSendNotification(
        producerId,
        '🚚 Pickup Requested!',
        `${req.user.name} has requested a pickup for your waste listing (${listing.weight} kg of ${listing.category.replace('_', ' ')}).`,
        'pickup_request',
        io
      );

      res.status(201).json(request);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to create pickup request' });
    }
  });

  // Get My Requests (Handles incoming for food business, or outgoing for biomass company)
  router.get('/requests/my-requests', authenticateToken, async (req, res) => {
    try {
      let requests = [];
      if (req.user.role === 'food_business') {
        requests = await db.requests.findForProducer(req.user._id);
      } else {
        requests = await db.requests.findForConsumer(req.user._id);
      }
      res.json(requests);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to fetch pickup requests' });
    }
  });

  // Approve, Decline, or Complete Request
  router.put('/requests/:id', authenticateToken, async (req, res) => {
    try {
      const { status } = req.body; // 'accepted', 'declined', 'completed'
      const reqId = req.params.id;

      const request = await db.requests.findById(reqId);
      if (!request) {
        return res.status(404).json({ message: 'Pickup request not found' });
      }

      const listing = await db.listings.findById(request.listing._id || request.listing);
      if (!listing) {
        return res.status(404).json({ message: 'Associated listing not found' });
      }

      if (req.user.role === 'food_business') {
        const listingProducerId = listing.producer._id || listing.producer;
        if (listingProducerId.toString() !== req.user._id.toString()) {
          return res.status(403).json({ message: 'Unauthorized action' });
        }

        if (status === 'accepted') {
          await db.requests.update(reqId, { status: 'accepted' });
          await db.listings.update(listing._id, { status: 'scheduled' });

          // Notify Biomass Co
          await createAndSendNotification(
            request.consumer._id || request.consumer,
            '✅ Pickup Request Approved!',
            `Food business has approved your pickup request for ${listing.weight} kg of ${listing.category.replace('_', ' ')}.`,
            'status_change',
            io
          );
        } else if (status === 'declined') {
          await db.requests.update(reqId, { status: 'declined' });
          await db.listings.update(listing._id, { status: 'available' });

          // Notify Biomass Co
          await createAndSendNotification(
            request.consumer._id || request.consumer,
            '❌ Pickup Request Declined',
            `Food business declined your pickup request for ${listing.weight} kg of ${listing.category.replace('_', ' ')}. Listing is back online.`,
            'status_change',
            io
          );
        }
      } else if (req.user.role === 'biomass_company') {
        const consumerId = request.consumer._id || request.consumer;
        if (consumerId.toString() !== req.user._id.toString()) {
          return res.status(403).json({ message: 'Unauthorized action' });
        }

        if (status === 'completed') {
          await db.requests.update(reqId, { status: 'completed' });
          await db.listings.update(listing._id, { status: 'collected' });

          // Notify Food Business
          const producerId = listing.producer._id || listing.producer;
          await createAndSendNotification(
            producerId,
            '🎉 Recycle Completed!',
            `Biomass company has collected the waste. Thank you for contributing to organic resource recycling!`,
            'status_change',
            io
          );
        } else if (status === 'declined') {
          await db.requests.update(reqId, { status: 'declined' });
          await db.listings.update(listing._id, { status: 'available' });

          // Notify Food Business
          const producerId = listing.producer._id || listing.producer;
          await createAndSendNotification(
            producerId,
            '⚠️ Pickup Request Canceled',
            `Biomass company has canceled their scheduled pickup. The resource is available again.`,
            'status_change',
            io
          );
        }
      }

      res.json({ message: 'Request status updated successfully' });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to update request' });
    }
  });

  // Delete Pickup Request (Recycler consumer only - clear from history)
  router.delete('/requests/:id', authenticateToken, async (req, res) => {
    try {
      const reqId = req.params.id;
      const request = await db.requests.findById(reqId);

      if (!request) {
        return res.status(404).json({ message: 'Pickup request not found' });
      }

      // Check owner (the consumer who requested it)
      const consumerId = request.consumer._id || request.consumer;
      if (consumerId.toString() !== req.user._id.toString()) {
        return res.status(403).json({ message: 'Unauthorized action' });
      }

      // We can only delete completed or declined requests (history items)
      if (request.status !== 'completed' && request.status !== 'declined') {
        return res.status(400).json({ message: 'Only completed or canceled requests can be removed from history' });
      }

      // Delete from database
      if (dbType === 'mongodb') {
        await mongoose.model('Request').findByIdAndDelete(reqId);
      } else {
        mockData.requests = mockData.requests.filter(r => r._id !== reqId);
        saveMockData();
      }

      res.json({ message: 'Request removed from history successfully' });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to delete request from history' });
    }
  });


  // --- NOTIFICATION ROUTES ---

  // Get My Notifications
  router.get('/notifications', authenticateToken, async (req, res) => {
    try {
      const notifs = await db.notifications.findForUser(req.user._id);
      res.json(notifs);
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to fetch notifications' });
    }
  });

  // Mark Notification as Read
  router.put('/notifications/:id/read', authenticateToken, async (req, res) => {
    try {
      await db.notifications.markRead(req.params.id);
      res.json({ success: true });
    } catch (err) {
      console.error(err);
      res.status(500).json({ message: 'Failed to mark notification read' });
    }
  });

  return router;
};
