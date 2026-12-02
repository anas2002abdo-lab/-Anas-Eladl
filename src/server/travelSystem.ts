import type { Request, Response, Express } from 'express';
import { db, uid } from './db.ts';
import { requireAuth, optionalAuth, requireRole, ALL_ADMIN_ROLES } from './auth.ts';

export function initTravelSchema(): void {
  const capCols = db.prepare("PRAGMA table_info('captains')").all() as Array<{ name: string }>;
  const hasPrivate = capCols.some((c) => c.name === 'can_publish_private_travel');
  const hasPublic = capCols.some((c) => c.name === 'can_publish_public_travel');

  if (!hasPrivate) {
    db.exec("ALTER TABLE captains ADD COLUMN can_publish_private_travel INTEGER NOT NULL DEFAULT 0");
  }
  if (!hasPublic) {
    db.exec("ALTER TABLE captains ADD COLUMN can_publish_public_travel INTEGER NOT NULL DEFAULT 0");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS travel_trips (
      id TEXT PRIMARY KEY,
      captain_id TEXT NOT NULL REFERENCES captains(id) ON DELETE CASCADE,
      travel_type TEXT NOT NULL CHECK(travel_type IN ('private', 'public')),
      from_city TEXT NOT NULL,
      to_city TEXT NOT NULL,
      departure_time TEXT NOT NULL,
      price REAL NOT NULL,
      available_seats INTEGER NOT NULL DEFAULT 4,
      total_seats INTEGER NOT NULL DEFAULT 4,
      car_model TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS travel_bookings (
      id TEXT PRIMARY KEY,
      travel_trip_id TEXT NOT NULL REFERENCES travel_trips(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      seats_booked INTEGER NOT NULL DEFAULT 1,
      total_price REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_travel_trips_type_status ON travel_trips(travel_type, status);
    CREATE INDEX IF NOT EXISTS idx_travel_bookings_customer ON travel_bookings(customer_id);
  `);
}

export function registerTravelRoutes(app: Express): void {
  initTravelSchema();

  // 1. List active travel trips (for customers & guests, filtered by travel_type: 'private' or 'public')
  app.get('/api/travel-trips', (req: Request, res: Response) => {
    try {
      const auth = optionalAuth(req);
      const travelType = String(req.query.travel_type || 'public').trim().toLowerCase();
      const fromCity = String(req.query.from || '').trim();
      const toCity = String(req.query.to || '').trim();

      const clauses = ["t.status = 'active'"];
      const params: unknown[] = [];

      if (travelType === 'private' || travelType === 'public') {
        clauses.push('t.travel_type = ?');
        params.push(travelType);
      }
      if (fromCity) {
        clauses.push('LOWER(t.from_city) LIKE LOWER(?)');
        params.push(`%${fromCity}%`);
      }
      if (toCity) {
        clauses.push('LOWER(t.to_city) LIKE LOWER(?)');
        params.push(`%${toCity}%`);
      }

      const where = `WHERE ${clauses.join(' AND ')}`;
      const rows = db
        .prepare(`
          SELECT t.*, c.full_name as captain_name, c.phone as captain_phone, c.rating_avg as captain_rating, c.vehicle_type, c.plate_number, c.avatar_url as captain_avatar
          FROM travel_trips t
          JOIN captains c ON c.id = t.captain_id
          ${where}
          ORDER BY t.departure_time ASC
          LIMIT 100
        `)
        .all(...params) as Array<Record<string, any>>;

      res.json({
        ok: true,
        travel_trips: rows.map((r) => {
          const safePhone = auth ? r.captain_phone : null;
          return {
            ...r,
            captain_phone: safePhone,
            price: Number(r.price || 0),
            available_seats: Number(r.available_seats || 0),
            total_seats: Number(r.total_seats || 0),
            captain: {
              id: r.captain_id,
              name: r.captain_name,
              phone: safePhone,
              rating: Number(r.captain_rating || 5.0),
              vehicle_type: r.vehicle_type,
              plate_number: r.plate_number,
              avatar_url: r.captain_avatar,
            },
          };
        }),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب رحلات السفر' });
    }
  });

  // 2. Captain publishes/announces a travel trip
  app.post('/api/captain/travel-trips', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      const captainId = req.auth!.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const travelType = String(body.travel_type || 'public').trim().toLowerCase();
      const fromCity = String(body.from_city || '').trim();
      const toCity = String(body.to_city || '').trim();
      const departureTime = String(body.departure_time || '').trim();
      const price = Number(body.price || 0);
      const totalSeats = Number(body.total_seats || 4);
      const carModel = String(body.car_model || '').trim();
      const notes = String(body.notes || '').trim();

      if (!fromCity || !toCity) {
        return res.status(400).json({ error: 'يرجى تحديد مدينة الانطلاق ومدينة الوصول' });
      }
      if (!departureTime) {
        return res.status(400).json({ error: 'يرجى تحديد موعد السفر' });
      }
      if (price <= 0) {
        return res.status(400).json({ error: 'يرجى إدخال سعر صحيح للرحلة' });
      }
      if (travelType !== 'private' && travelType !== 'public') {
        return res.status(400).json({ error: 'نوع رحلة السفر غير صالح (يجب أن يكون خاص أو عام)' });
      }

      // Check captain publishing permissions
      const captain = db.prepare('SELECT * FROM captains WHERE id = ?').get(captainId) as Record<string, any> | undefined;
      if (!captain) {
        return res.status(404).json({ error: 'بيانات الكابتن غير موجودة' });
      }

      if (travelType === 'private' && Number(captain.can_publish_private_travel || 0) !== 1) {
        return res.status(403).json({ error: 'حسابك غير مصرح له بنشر رحلات سفر خاصة. يرجى مراجعة الإدارة.' });
      }
      if (travelType === 'public' && Number(captain.can_publish_public_travel || 0) !== 1) {
        return res.status(403).json({ error: 'حسابك غير مصرح له بنشر رحلات سفر عامة. يرجى مراجعة الإدارة.' });
      }

      const tripId = uid('trv');
      db.prepare(`
        INSERT INTO travel_trips (id, captain_id, travel_type, from_city, to_city, departure_time, price, available_seats, total_seats, car_model, notes, status)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
      `).run(
        tripId,
        captainId,
        travelType,
        fromCity,
        toCity,
        departureTime,
        price,
        totalSeats,
        totalSeats,
        carModel || captain.vehicle_model || '',
        notes
      );

      const created = db.prepare('SELECT * FROM travel_trips WHERE id = ?').get(tripId);
      res.status(201).json({ ok: true, travel_trip: created });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر نشر رحلة السفر' });
    }
  });

  // 3. Captain lists own travel trips
  app.get('/api/captain/travel-trips', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      const captainId = req.auth!.id;
      const trips = db
        .prepare('SELECT * FROM travel_trips WHERE captain_id = ? ORDER BY created_at DESC')
        .all(captainId);
      res.json({ ok: true, travel_trips: trips });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب رحلات السفر' });
    }
  });

  // 4. Captain updates travel trip status (cancel / complete)
  app.patch('/api/captain/travel-trips/:id/status', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      const captainId = req.auth!.id;
      const tripId = req.params.id;
      const status = String(req.body?.status || '').trim();

      if (!['active', 'completed', 'cancelled'].includes(status)) {
        return res.status(400).json({ error: 'حالة الرحلة غير صالحة' });
      }

      const trip = db.prepare('SELECT * FROM travel_trips WHERE id = ? AND captain_id = ?').get(tripId, captainId);
      if (!trip) {
        return res.status(404).json({ error: 'رحلة السفر غير موجودة أو لا تملك صلاحية تعديلها' });
      }

      db.prepare('UPDATE travel_trips SET status = ? WHERE id = ?').run(status, tripId);
      res.json({ ok: true, message: 'تم تحديث حالة رحلة السفر بنجاح' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة رحلة السفر' });
    }
  });

  // 5. Customer books a seat on travel trip
  app.post('/api/travel-trips/:id/book', requireAuth, requireRole('customer', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      const customerId = req.auth!.id;
      const tripId = req.params.id;
      const rawSeats = Number(req.body?.seats_booked ?? 1);
      if (!Number.isInteger(rawSeats) || rawSeats < 1 || rawSeats > 20) {
        return res.status(400).json({ error: 'عدد المقاعد المطلوبة غير صالح' });
      }
      const seatsRequested = rawSeats;

      const trip = db.prepare('SELECT * FROM travel_trips WHERE id = ? AND status = ?').get(tripId, 'active') as Record<string, any> | undefined;
      if (!trip) {
        return res.status(404).json({ error: 'رحلة السفر غير متاحة أو منتهية' });
      }

      const totalPrice = Number(trip.price) * seatsRequested;
      const bookingId = uid('tbk');

      const booked = db.transaction(() => {
        const deduct = db.prepare(`
          UPDATE travel_trips
          SET available_seats = available_seats - ?
          WHERE id = ? AND status = 'active' AND available_seats >= ?
        `).run(seatsRequested, tripId, seatsRequested);

        if (deduct.changes === 0) {
          return false;
        }

        db.prepare(`
          INSERT INTO travel_bookings (id, travel_trip_id, customer_id, seats_booked, total_price, status)
          VALUES (?, ?, ?, ?, ?, 'confirmed')
        `).run(bookingId, tripId, customerId, seatsRequested, totalPrice);

        return true;
      })();

      if (!booked) {
        return res.status(409).json({ error: 'عدد المقاعد المتاحة لا يكفي لحجزك' });
      }

      const booking = db.prepare('SELECT * FROM travel_bookings WHERE id = ?').get(bookingId);
      res.status(201).json({ ok: true, booking, message: 'تم تأكيد حجز رحلة السفر بنجاح' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إتمام الحجز' });
    }
  });

  // 6. Customer lists own travel bookings
  app.get('/api/customer/travel-bookings', requireAuth, requireRole('customer', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      const customerId = req.auth!.id;
      const bookings = db
        .prepare(`
          SELECT b.*, t.travel_type, t.from_city, t.to_city, t.departure_time, t.car_model, t.notes, c.full_name as captain_name, c.phone as captain_phone, c.vehicle_type, c.plate_number
          FROM travel_bookings b
          JOIN travel_trips t ON t.id = b.travel_trip_id
          JOIN captains c ON c.id = t.captain_id
          WHERE b.customer_id = ?
          ORDER BY b.created_at DESC
        `)
        .all(customerId);

      res.json({ ok: true, bookings });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب حجوزات السفر' });
    }
  });

  // 7. Admin updates captain travel publishing permissions
  app.patch('/api/admin/captains/:id/travel-permissions', requireAuth, requireRole(...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      const captainId = req.params.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const canPrivate = Number(body.can_publish_private_travel ? 1 : 0);
      const canPublic = Number(body.can_publish_public_travel ? 1 : 0);

      const captain = db.prepare('SELECT id FROM captains WHERE id = ?').get(captainId);
      if (!captain) {
        return res.status(404).json({ error: 'الكابتن غير موجود' });
      }

      db.prepare(`
        UPDATE captains SET can_publish_private_travel = ?, can_publish_public_travel = ? WHERE id = ?
      `).run(canPrivate, canPublic, captainId);

      const updated = db.prepare('SELECT id, full_name, can_publish_private_travel, can_publish_public_travel FROM captains WHERE id = ?').get(captainId);
      res.json({ ok: true, captain: updated, message: 'تم تحديث صلاحيات نشر رحلات السفر بنجاح' });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث صلاحيات السفر' });
    }
  });
}
