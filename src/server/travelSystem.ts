import crypto from 'crypto';
import type { Request, Response, Express } from 'express';
import { db, uid } from './db.ts';
import { requireAuth, optionalAuth, requireRole, ALL_ADMIN_ROLES } from './auth.ts';

const MAX_SEATS_PER_CUSTOMER_PER_TRIP = 3;

function generateTicketNumber(): string {
  const token = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `OTL-TRV-${token}`;
}

function parseDepartureIso(input: unknown, durationMinutesRaw?: unknown): string | null {
  const durationMin = Number(durationMinutesRaw);
  if (Number.isFinite(durationMin) && durationMin >= 5 && durationMin <= 60 * 24 * 30) {
    return new Date(Date.now() + Math.round(durationMin) * 60_000).toISOString();
  }
  const raw = String(input ?? '').trim();
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString();
}

function formatDepartureLabel(iso: string | null, fallbackText: string): string {
  if (fallbackText.trim()) return fallbackText.trim();
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  try {
    return d.toLocaleString('ar-EG', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    });
  } catch {
    return iso;
  }
}

function computeRemainingSeconds(departureAt: unknown): number | null {
  const raw = String(departureAt ?? '').trim();
  if (!raw) return null;
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) return null;
  return Math.max(0, Math.floor((ts - Date.now()) / 1000));
}

export function expireElapsedTravelTrips(): void {
  const nowIso = new Date().toISOString();
  try {
    db.prepare(`
      UPDATE travel_trips
      SET status = 'expired', ended_reason = 'expired'
      WHERE status = 'active'
        AND departure_at IS NOT NULL
        AND departure_at != ''
        AND departure_at <= ?
    `).run(nowIso);

    db.prepare(`
      UPDATE travel_trips
      SET status = 'full', ended_reason = 'full'
      WHERE status = 'active'
        AND available_seats <= 0
    `).run();
  } catch {
    // ignore if table not initialized yet
  }
}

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
      pickup_location TEXT NOT NULL DEFAULT '',
      departure_time TEXT NOT NULL,
      departure_at TEXT,
      price REAL NOT NULL,
      available_seats INTEGER NOT NULL DEFAULT 4,
      total_seats INTEGER NOT NULL DEFAULT 4,
      car_model TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active',
      ended_reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS travel_bookings (
      id TEXT PRIMARY KEY,
      ticket_number TEXT NOT NULL DEFAULT '',
      travel_trip_id TEXT NOT NULL REFERENCES travel_trips(id) ON DELETE CASCADE,
      customer_id TEXT NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_phone TEXT NOT NULL DEFAULT '',
      seats_booked INTEGER NOT NULL DEFAULT 1,
      total_price REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'confirmed',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_travel_trips_type_status ON travel_trips(travel_type, status);
    CREATE INDEX IF NOT EXISTS idx_travel_bookings_customer ON travel_bookings(customer_id);
    CREATE INDEX IF NOT EXISTS idx_travel_bookings_trip ON travel_bookings(travel_trip_id);
  `);

  // Backward-compatible migrations for existing SQLite databases
  const tripCols = db.prepare("PRAGMA table_info('travel_trips')").all() as Array<{ name: string }>;
  if (!tripCols.some((c) => c.name === 'pickup_location')) {
    db.exec("ALTER TABLE travel_trips ADD COLUMN pickup_location TEXT NOT NULL DEFAULT ''");
  }
  if (!tripCols.some((c) => c.name === 'departure_at')) {
    db.exec("ALTER TABLE travel_trips ADD COLUMN departure_at TEXT");
  }
  if (!tripCols.some((c) => c.name === 'ended_reason')) {
    db.exec("ALTER TABLE travel_trips ADD COLUMN ended_reason TEXT NOT NULL DEFAULT ''");
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_travel_trips_departure_at ON travel_trips(departure_at)');

  const bookingCols = db.prepare("PRAGMA table_info('travel_bookings')").all() as Array<{ name: string }>;
  if (!bookingCols.some((c) => c.name === 'ticket_number')) {
    db.exec("ALTER TABLE travel_bookings ADD COLUMN ticket_number TEXT NOT NULL DEFAULT ''");
  }
  if (!bookingCols.some((c) => c.name === 'customer_name')) {
    db.exec("ALTER TABLE travel_bookings ADD COLUMN customer_name TEXT NOT NULL DEFAULT ''");
  }
  if (!bookingCols.some((c) => c.name === 'customer_phone')) {
    db.exec("ALTER TABLE travel_bookings ADD COLUMN customer_phone TEXT NOT NULL DEFAULT ''");
  }
}

export function registerTravelRoutes(app: Express): void {
  initTravelSchema();

  // 1. List active, unexpired, available travel trips (for customers & guests)
  app.get('/api/travel-trips', (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const auth = optionalAuth(req);
      const travelType = String(req.query.travel_type || '').trim().toLowerCase();
      const fromCity = String(req.query.from || '').trim();
      const toCity = String(req.query.to || '').trim();
      const nowIso = new Date().toISOString();

      const clauses = [
        "t.status = 'active'",
        't.available_seats > 0',
        "(t.departure_at IS NULL OR t.departure_at = '' OR t.departure_at > ?)",
      ];
      const params: unknown[] = [nowIso];

      if (travelType === 'private' || travelType === 'public') {
        clauses.push('t.travel_type = ?');
        params.push(travelType);
      }
      if (fromCity) {
        clauses.push('(LOWER(t.from_city) LIKE LOWER(?) OR LOWER(t.pickup_location) LIKE LOWER(?))');
        params.push(`%${fromCity}%`, `%${fromCity}%`);
      }
      if (toCity) {
        clauses.push('LOWER(t.to_city) LIKE LOWER(?)');
        params.push(`%${toCity}%`);
      }

      const where = `WHERE ${clauses.join(' AND ')}`;
      const rows = db
        .prepare(`
          SELECT t.*, c.full_name as captain_name, c.phone as captain_phone, c.rating_avg as captain_rating, c.vehicle_type, c.vehicle_model, c.plate_number, c.avatar_url as captain_avatar
          FROM travel_trips t
          JOIN captains c ON c.id = t.captain_id
          ${where}
          ORDER BY COALESCE(NULLIF(t.departure_at, ''), t.departure_time) ASC
          LIMIT 100
        `)
        .all(...params) as Array<Record<string, any>>;

      res.json({
        ok: true,
        max_seats_per_booking: MAX_SEATS_PER_CUSTOMER_PER_TRIP,
        travel_trips: rows.map((r) => {
          const safePhone = auth ? r.captain_phone : null;
          const totalSeats = Number(r.total_seats || 0);
          const availSeats = Number(r.available_seats || 0);
          return {
            ...r,
            pickup_location: String(r.pickup_location || r.from_city || ''),
            departure_at: r.departure_at || null,
            remaining_seconds: computeRemainingSeconds(r.departure_at),
            price: Number(r.price || 0),
            available_seats: availSeats,
            total_seats: totalSeats,
            booked_seats: Math.max(0, totalSeats - availSeats),
            max_bookable_seats: Math.min(MAX_SEATS_PER_CUSTOMER_PER_TRIP, Math.max(0, availSeats)),
            captain_phone: safePhone,
            car_model: String(r.car_model || r.vehicle_model || ''),
            captain: {
              id: r.captain_id,
              name: r.captain_name,
              phone: safePhone,
              rating: Number(r.captain_rating || 5.0),
              vehicle_type: r.vehicle_type,
              vehicle_model: r.vehicle_model,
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

  // 2. Captain publishes/announces a timed travel trip
  app.post('/api/captain/travel-trips', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const captainId = req.auth!.id;
      const body = (req.body || {}) as Record<string, unknown>;
      const travelType = String(body.travel_type || 'public').trim().toLowerCase();
      const fromCity = String(body.from_city || '').trim();
      const toCity = String(body.to_city || '').trim();
      const pickupLocation = String(body.pickup_location || '').trim();
      const rawDepartureTime = String(body.departure_time || '').trim();
      const departureAt = parseDepartureIso(body.departure_at ?? body.departure_time, body.duration_minutes);
      const price = Number(body.price || 0);
      const totalSeats = Math.trunc(Number(body.total_seats || 4));
      const carModel = String(body.car_model || '').trim();
      const notes = String(body.notes || '').trim();

      if (!fromCity || !toCity) {
        return res.status(400).json({ error: 'يرجى تحديد مدينة الانطلاق ومدينة الوصول' });
      }
      if (!pickupLocation) {
        return res.status(400).json({ error: 'يرجى تحديد مكان التواجد ونقطة التجمع للركاب' });
      }
      if (!departureAt && !rawDepartureTime) {
        return res.status(400).json({ error: 'يرجى تحديد موعد انطلاق الرحلة (موعد انتهاء الإعلان)' });
      }
      if (departureAt && Date.parse(departureAt) <= Date.now() + 60_000) {
        return res.status(400).json({ error: 'يجب أن يكون موعد الانطلاق في وقت قادم (بعد دقيقة على الأقل من الآن)' });
      }
      if (!Number.isFinite(price) || price <= 0) {
        return res.status(400).json({ error: 'يرجى إدخال أجرة صحيحة للفرد' });
      }
      if (!Number.isInteger(totalSeats) || totalSeats < 1 || totalSeats > 50) {
        return res.status(400).json({ error: 'يرجى إدخال عدد مقاعد متاحة صحيح (من 1 إلى 50)' });
      }
      if (travelType !== 'private' && travelType !== 'public') {
        return res.status(400).json({ error: 'نوع رحلة السفر غير صالح (يجب أن يكون خاص أو عام)' });
      }

      const captain = db.prepare('SELECT * FROM captains WHERE id = ?').get(captainId) as Record<string, any> | undefined;
      if (!captain) {
        return res.status(404).json({ error: 'بيانات الطيار غير موجودة' });
      }

      const canPrivate = Number(captain.can_publish_private_travel || 0) === 1;
      const canPublic = Number(captain.can_publish_public_travel || 0) === 1;

      if (travelType === 'private' && !canPrivate) {
        return res.status(403).json({ error: 'حسابك غير مصرح له بنشر رحلات سفر خاصة. يرجى مراجعة الإدارة.' });
      }
      if (travelType === 'public' && !canPublic) {
        return res.status(403).json({ error: 'حسابك غير مصرح له بنشر رحلات سفر عامة. يرجى مراجعة الإدارة.' });
      }

      const departureLabel = formatDepartureLabel(departureAt, rawDepartureTime);
      const tripId = uid('trv');
      db.prepare(`
        INSERT INTO travel_trips (
          id, captain_id, travel_type, from_city, to_city, pickup_location,
          departure_time, departure_at, price, available_seats, total_seats,
          car_model, notes, status, ended_reason
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', '')
      `).run(
        tripId,
        captainId,
        travelType,
        fromCity,
        toCity,
        pickupLocation,
        departureLabel,
        departureAt,
        price,
        totalSeats,
        totalSeats,
        carModel || captain.vehicle_model || '',
        notes
      );

      const created = db.prepare('SELECT * FROM travel_trips WHERE id = ?').get(tripId) as Record<string, any>;
      res.status(201).json({
        ok: true,
        message: 'تم نشر إعلان السفر بنجاح وسيتم إغلاقه تلقائيًا عند موعد الانطلاق أو اكتمال المقاعد',
        travel_trip: {
          ...created,
          remaining_seconds: computeRemainingSeconds(created?.departure_at),
          booked_seats: 0,
          bookings: [],
        },
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر نشر إعلان السفر' });
    }
  });

  // 3. Captain lists own travel trips + booked passengers + permissions
  app.get('/api/captain/travel-trips', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const captainId = req.auth!.id;
      const captain = db
        .prepare('SELECT id, full_name, vehicle_model, plate_number, can_publish_private_travel, can_publish_public_travel FROM captains WHERE id = ?')
        .get(captainId) as Record<string, any> | undefined;

      const trips = db
        .prepare('SELECT * FROM travel_trips WHERE captain_id = ? ORDER BY created_at DESC LIMIT 60')
        .all(captainId) as Array<Record<string, any>>;

      const tripIds = trips.map((t) => String(t.id));
      const bookingsByTrip = new Map<string, Array<Record<string, any>>>();
      if (tripIds.length > 0) {
        const placeholders = tripIds.map(() => '?').join(',');
        const bookingRows = db
          .prepare(`
            SELECT b.*,
              COALESCE(NULLIF(b.customer_name, ''), cu.full_name, 'عميل اطلبها') as passenger_name,
              COALESCE(NULLIF(b.customer_phone, ''), cu.phone, '') as passenger_phone
            FROM travel_bookings b
            LEFT JOIN customers cu ON cu.id = b.customer_id
            WHERE b.travel_trip_id IN (${placeholders})
            ORDER BY b.created_at DESC
          `)
          .all(...tripIds) as Array<Record<string, any>>;

        for (const row of bookingRows) {
          const tid = String(row.travel_trip_id);
          const list = bookingsByTrip.get(tid) || [];
          list.push({
            id: row.id,
            ticket_number: row.ticket_number || `OTL-TRV-${String(row.id).slice(-6).toUpperCase()}`,
            customer_id: row.customer_id,
            customer_name: row.passenger_name,
            customer_phone: row.passenger_phone,
            seats_booked: Number(row.seats_booked || 1),
            total_price: Number(row.total_price || 0),
            status: row.status,
            created_at: row.created_at,
          });
          bookingsByTrip.set(tid, list);
        }
      }

      res.json({
        ok: true,
        permissions: {
          can_publish_private_travel: Boolean(Number(captain?.can_publish_private_travel || 0)),
          can_publish_public_travel: Boolean(Number(captain?.can_publish_public_travel || 0)),
        },
        travel_trips: trips.map((t) => {
          const totalSeats = Number(t.total_seats || 0);
          const availSeats = Number(t.available_seats || 0);
          return {
            ...t,
            pickup_location: String(t.pickup_location || t.from_city || ''),
            price: Number(t.price || 0),
            total_seats: totalSeats,
            available_seats: availSeats,
            booked_seats: Math.max(0, totalSeats - availSeats),
            remaining_seconds: t.status === 'active' ? computeRemainingSeconds(t.departure_at) : 0,
            bookings: bookingsByTrip.get(String(t.id)) || [],
          };
        }),
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر جلب إعلانات السفر' });
    }
  });

  // 4. Captain updates / ends a travel announcement early
  app.patch('/api/captain/travel-trips/:id/status', requireAuth, requireRole('captain'), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const captainId = req.auth!.id;
      const tripId = req.params.id;
      const requestedStatus = String(req.body?.status || '').trim().toLowerCase();

      if (!['active', 'completed', 'cancelled', 'ended'].includes(requestedStatus)) {
        return res.status(400).json({ error: 'حالة الإعلان غير صالحة' });
      }

      const trip = db
        .prepare('SELECT * FROM travel_trips WHERE id = ? AND captain_id = ?')
        .get(tripId, captainId) as Record<string, any> | undefined;
      if (!trip) {
        return res.status(404).json({ error: 'إعلان السفر غير موجود أو لا تملك صلاحية تعديله' });
      }

      const finalStatus = requestedStatus === 'ended' ? 'ended' : requestedStatus;
      const endedReason =
        finalStatus === 'ended' || finalStatus === 'cancelled' || finalStatus === 'completed'
          ? 'ended_by_captain'
          : '';

      db.prepare('UPDATE travel_trips SET status = ?, ended_reason = ? WHERE id = ?').run(
        finalStatus,
        endedReason,
        tripId
      );

      const updated = db.prepare('SELECT * FROM travel_trips WHERE id = ?').get(tripId);
      res.json({
        ok: true,
        travel_trip: updated,
        message:
          finalStatus === 'ended' || finalStatus === 'cancelled'
            ? 'تم إنهاء إعلان السفر وإيقاف استقبال حجوزات جديدة بنجاح'
            : 'تم تحديث حالة إعلان السفر بنجاح',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث حالة إعلان السفر' });
    }
  });

  // 5. Customer books seats on a travel trip (max 3 seats per customer per trip) and receives official ticket
  app.post('/api/travel-trips/:id/book', requireAuth, requireRole('customer', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const customerId = req.auth!.id;
      const tripId = req.params.id;
      const rawSeats = Number(req.body?.seats_booked ?? 1);
      if (!Number.isInteger(rawSeats) || rawSeats < 1 || rawSeats > MAX_SEATS_PER_CUSTOMER_PER_TRIP) {
        return res.status(400).json({
          error: `يمكنك الحجز لـ 1 حتى ${MAX_SEATS_PER_CUSTOMER_PER_TRIP} أفراد كحد أقصى فقط`,
        });
      }
      const seatsRequested = rawSeats;

      const trip = db
        .prepare(`
          SELECT t.*, c.full_name as captain_name, c.phone as captain_phone, c.vehicle_type, c.vehicle_model, c.plate_number
          FROM travel_trips t
          JOIN captains c ON c.id = t.captain_id
          WHERE t.id = ?
        `)
        .get(tripId) as Record<string, any> | undefined;

      if (!trip) {
        return res.status(404).json({ error: 'رحلة السفر غير موجودة' });
      }
      if (trip.status !== 'active') {
        const msg =
          trip.status === 'full'
            ? 'اكتمل عدد الركاب المحدد لهذه الرحلة وانتهى الإعلان'
            : trip.status === 'expired'
              ? 'انتهى موعد انطلاق هذه الرحلة ولم يعد الحجز متاحًا'
              : 'تم إنهاء إعلان هذه الرحلة من قِبل السائق';
        return res.status(409).json({ error: msg });
      }
      if (trip.departure_at && Date.parse(String(trip.departure_at)) <= Date.now()) {
        db.prepare("UPDATE travel_trips SET status = 'expired', ended_reason = 'expired' WHERE id = ?").run(tripId);
        return res.status(409).json({ error: 'انتهى موعد انطلاق هذه الرحلة ولم يعد الحجز متاحًا' });
      }

      // Enforce total cap of 3 seats per customer on the same trip
      const existingSeatsRow = db
        .prepare(`
          SELECT COALESCE(SUM(seats_booked), 0) as total
          FROM travel_bookings
          WHERE travel_trip_id = ? AND customer_id = ? AND status = 'confirmed'
        `)
        .get(tripId, customerId) as { total?: number } | undefined;
      const alreadyBooked = Number(existingSeatsRow?.total || 0);
      if (alreadyBooked + seatsRequested > MAX_SEATS_PER_CUSTOMER_PER_TRIP) {
        const remainingAllowed = Math.max(0, MAX_SEATS_PER_CUSTOMER_PER_TRIP - alreadyBooked);
        return res.status(400).json({
          error:
            remainingAllowed > 0
              ? `لقد حجزت ${alreadyBooked} مقعدًا بالفعل في هذه الرحلة، ويمكنك حجز ${remainingAllowed} مقعدًا إضافيًا فقط (الحد الأقصى 3 أفراد)`
              : 'لقد وصلت للحد الأقصى المسموح به للحجز في هذه الرحلة (3 أفراد كحد أقصى)',
        });
      }

      const customerRow = db
        .prepare('SELECT id, full_name, phone FROM customers WHERE id = ?')
        .get(customerId) as Record<string, any> | undefined;
      const customerName = String(customerRow?.full_name || req.auth!.fullName || 'عميل اطلبها');
      const customerPhone = String(customerRow?.phone || '');

      const totalPrice = Number(trip.price) * seatsRequested;
      const bookingId = uid('tbk');
      const ticketNumber = generateTicketNumber();

      const booked = db.transaction(() => {
        const deduct = db.prepare(`
          UPDATE travel_trips
          SET available_seats = available_seats - ?,
              status = CASE WHEN available_seats - ? <= 0 THEN 'full' ELSE status END,
              ended_reason = CASE WHEN available_seats - ? <= 0 THEN 'full' ELSE ended_reason END
          WHERE id = ? AND status = 'active' AND available_seats >= ?
        `).run(seatsRequested, seatsRequested, seatsRequested, tripId, seatsRequested);

        if (deduct.changes === 0) {
          return false;
        }

        db.prepare(`
          INSERT INTO travel_bookings (
            id, ticket_number, travel_trip_id, customer_id, customer_name, customer_phone,
            seats_booked, total_price, status
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'confirmed')
        `).run(bookingId, ticketNumber, tripId, customerId, customerName, customerPhone, seatsRequested, totalPrice);

        return true;
      })();

      if (!booked) {
        return res.status(409).json({ error: 'عدد المقاعد المتاحة لا يكفي لحجزك أو اكتمل عدد الركاب للتو' });
      }

      const booking = db.prepare('SELECT * FROM travel_bookings WHERE id = ?').get(bookingId) as Record<string, any>;
      const ticket = {
        ...booking,
        ticket_number: booking.ticket_number || ticketNumber,
        customer_name: customerName,
        customer_phone: customerPhone,
        travel_type: trip.travel_type,
        from_city: trip.from_city,
        to_city: trip.to_city,
        pickup_location: trip.pickup_location || trip.from_city,
        departure_time: trip.departure_time,
        departure_at: trip.departure_at || null,
        unit_price: Number(trip.price || 0),
        car_model: trip.car_model || trip.vehicle_model || '',
        vehicle_type: trip.vehicle_type || '',
        plate_number: trip.plate_number || '',
        notes: trip.notes || '',
        captain_name: trip.captain_name || '',
        captain_phone: trip.captain_phone || '',
      };

      res.status(201).json({
        ok: true,
        booking: ticket,
        ticket,
        message: 'تم تأكيد حجز رحلة السفر وإصدار التذكرة بنجاح',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر إتمام الحجز' });
    }
  });

  // 6. Customer lists own travel bookings / tickets
  app.get('/api/customer/travel-bookings', requireAuth, requireRole('customer', ...ALL_ADMIN_ROLES), (req: Request, res: Response) => {
    try {
      expireElapsedTravelTrips();
      const customerId = req.auth!.id;
      const bookings = db
        .prepare(`
          SELECT b.*,
            COALESCE(NULLIF(b.customer_name, ''), cu.full_name, 'عميل اطلبها') as resolved_customer_name,
            COALESCE(NULLIF(b.customer_phone, ''), cu.phone, '') as resolved_customer_phone,
            t.travel_type, t.from_city, t.to_city, t.pickup_location, t.departure_time, t.departure_at,
            t.price as unit_price, t.car_model, t.notes, t.status as trip_status,
            c.full_name as captain_name, c.phone as captain_phone, c.vehicle_type, c.vehicle_model, c.plate_number
          FROM travel_bookings b
          JOIN travel_trips t ON t.id = b.travel_trip_id
          JOIN captains c ON c.id = t.captain_id
          LEFT JOIN customers cu ON cu.id = b.customer_id
          WHERE b.customer_id = ?
          ORDER BY b.created_at DESC
        `)
        .all(customerId) as Array<Record<string, any>>;

      res.json({
        ok: true,
        bookings: bookings.map((b) => ({
          ...b,
          ticket_number: b.ticket_number || `OTL-TRV-${String(b.id).slice(-6).toUpperCase()}`,
          customer_name: b.resolved_customer_name,
          customer_phone: b.resolved_customer_phone,
          pickup_location: b.pickup_location || b.from_city,
          car_model: b.car_model || b.vehicle_model || '',
          unit_price: Number(b.unit_price || 0),
          seats_booked: Number(b.seats_booked || 1),
          total_price: Number(b.total_price || 0),
        })),
      });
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

      const updated = db
        .prepare('SELECT id, full_name, can_publish_private_travel, can_publish_public_travel FROM captains WHERE id = ?')
        .get(captainId) as Record<string, any>;
      res.json({
        ok: true,
        captain: {
          ...updated,
          can_publish_private_travel: Boolean(Number(updated.can_publish_private_travel || 0)),
          can_publish_public_travel: Boolean(Number(updated.can_publish_public_travel || 0)),
        },
        message: 'تم تحديث صلاحيات نشر رحلات السفر بنجاح',
      });
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'تعذر تحديث صلاحيات السفر' });
    }
  });
}
