const crypto = require('crypto');

let blobs = null;
try { blobs = require('@netlify/blobs'); } catch (e) { blobs = null; }

const DEFAULTS = {
  siteName: 'SHAHZADA EXPRESS',
  tagline: 'Online Ticket Booking',
  announcement: '',
  whatsapp: '923372312248',
  bookingOpen: true,
  buses: [
    { route: 'Karachi → Khan Bela', type: 'AC', time: '8:00 PM', fare: '' },
    { route: 'Karachi → Khanpur', type: 'AC', time: '10:00 PM', fare: '' }
  ]
};

function hash(pw, salt) {
  return crypto.createHash('sha256').update(salt + ':' + pw).digest('hex');
}

async function getStore() {
  if (!blobs) return null;
  return blobs.getStore('shahzada');
}

exports.handler = async (event) => {
  if (blobs && blobs.connectLambda) { try { blobs.connectLambda(event); } catch (e) {} }
  const headers = { 'Content-Type': 'application/json' };
  try {
    const store = await getStore();
    if (!store) return { statusCode: 500, headers, body: JSON.stringify({ error: 'storage unavailable' }) };

    if (event.httpMethod === 'GET') {
      const settings = (await store.get('settings', { type: 'json' })) || DEFAULTS;
      const pw = await store.get('adminpw', { type: 'json' });
      const ratings = (await store.get('ratings', { type: 'json' })) || [];
      return { statusCode: 200, headers, body: JSON.stringify({ settings, passwordSet: !!pw, ratings: ratings.slice(0, 6) }) };
    }

    if (event.httpMethod === 'POST') {
      const body = JSON.parse(event.body || '{}');
      const pw = await store.get('adminpw', { type: 'json' });

      if (body.action === 'alert-open' || body.action === 'alert-login-fail') {
        const alerts = (await store.get('alerts', { type: 'json' })) || [];
        alerts.unshift({ type: body.action, time: new Date().toISOString(), ua: String(event.headers['user-agent'] || '').slice(0, 120) });
        await store.setJSON('alerts', alerts.slice(0, 50));
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }

      if (body.action === 'rating') {
        const ratings = (await store.get('ratings', { type: 'json' })) || [];
        ratings.unshift({ stars: Math.min(5, Math.max(1, parseInt(body.stars) || 5)), name: String(body.name || 'Passenger').slice(0, 40), text: String(body.text || '').slice(0, 200), time: new Date().toISOString() });
        await store.setJSON('ratings', ratings.slice(0, 50));
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, ratings: ratings.slice(0, 6) }) };
      }

      if (body.action === 'book') {
        const bookings = (await store.get('bookings', { type: 'json' })) || [];
        const code = 'SE-' + Math.random().toString(36).slice(2, 8).toUpperCase();
        const booking = {
          code,
          route: String(body.route || '').slice(0, 80),
          date: String(body.date || '').slice(0, 20),
          name: String(body.name || '').slice(0, 60),
          mobile: String(body.mobile || '').replace(/[^0-9+]/g, '').slice(0, 15),
          seats: Array.isArray(body.seats) ? body.seats.slice(0, 40).map(x => parseInt(x)).filter(x => x >= 20 && x <= 40) : [],
          fare: String(body.fare || '').slice(0, 30),
          payment: String(body.payment || 'Cash').slice(0, 30),
          status: 'Pending',
          time: new Date().toISOString()
        };
        // seat clash check
        const taken = new Set();
        bookings.filter(b => b.route === booking.route && b.date === booking.date && b.status !== 'Cancelled')
          .forEach(b => b.seats.forEach(x => taken.add(x)));
        const clash = booking.seats.filter(x => taken.has(x));
        if (clash.length) return { statusCode: 409, headers, body: JSON.stringify({ error: 'Seats already booked: ' + clash.join(', ') }) };
        bookings.unshift(booking);
        await store.setJSON('bookings', bookings.slice(0, 500));
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, booking }) };
      }

      if (body.action === 'seats') {
        const bookings = (await store.get('bookings', { type: 'json' })) || [];
        const taken = [];
        bookings.filter(b => b.route === body.route && b.date === body.date && b.status !== 'Cancelled')
          .forEach(b => b.seats.forEach(x => taken.push(x)));
        return { statusCode: 200, headers, body: JSON.stringify({ taken }) };
      }

      if (body.action === 'check') {
        const bookings = (await store.get('bookings', { type: 'json' })) || [];
        const b = bookings.find(x => x.code === String(body.code || '').toUpperCase() && x.mobile.replace(/[^0-9]/g, '').endsWith(String(body.mobile || '').replace(/[^0-9]/g, '').slice(-10)));
        if (!b) return { statusCode: 404, headers, body: JSON.stringify({ error: 'Booking not found' }) };
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, booking: b }) };
      }

      if (body.action === 'cancel') {
        const bookings = (await store.get('bookings', { type: 'json' })) || [];
        const b = bookings.find(x => x.code === String(body.code || '').toUpperCase() && x.mobile.replace(/[^0-9]/g, '').endsWith(String(body.mobile || '').replace(/[^0-9]/g, '').slice(-10)));
        if (!b) return { statusCode: 404, headers, body: JSON.stringify({ error: 'Booking not found' }) };
        b.status = 'Cancelled';
        await store.setJSON('bookings', bookings);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, booking: b }) };
      }

      if (body.action === 'setup') {
        if (pw) return { statusCode: 400, headers, body: JSON.stringify({ error: 'password already set' }) };
        if (!body.password || body.password.length < 4) return { statusCode: 400, headers, body: JSON.stringify({ error: 'password too short' }) };
        const salt = crypto.randomBytes(8).toString('hex');
        await store.setJSON('adminpw', { salt, hash: hash(body.password, salt) });
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }

      if (!pw || hash(body.password || '', pw.salt) !== pw.hash) {
        if (body.action === 'login') {
          const alerts = (await store.get('alerts', { type: 'json' })) || [];
          alerts.unshift({ type: 'alert-login-fail', time: new Date().toISOString(), ua: String(event.headers['user-agent'] || '').slice(0, 120) });
          await store.setJSON('alerts', alerts.slice(0, 50));
        }
        return { statusCode: 401, headers, body: JSON.stringify({ error: 'wrong password' }) };
      }

      if (body.action === 'login') {
        const settings = (await store.get('settings', { type: 'json' })) || DEFAULTS;
        const alerts = (await store.get('alerts', { type: 'json' })) || [];
        const bookings = (await store.get('bookings', { type: 'json' })) || [];
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, settings, alerts, bookings }) };
      }

      if (body.action === 'changepassword') {
        if (!body.newPassword || body.newPassword.length < 4) return { statusCode: 400, headers, body: JSON.stringify({ error: 'new password too short' }) };
        const salt2 = crypto.randomBytes(8).toString('hex');
        await store.setJSON('adminpw', { salt: salt2, hash: hash(body.newPassword, salt2) });
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true }) };
      }

      if (body.action === 'booking-status') {
        const bookings = (await store.get('bookings', { type: 'json' })) || [];
        const b = bookings.find(x => x.code === body.code);
        if (b) { b.status = ['Pending','Confirmed','Cancelled'].includes(body.status) ? body.status : b.status; await store.setJSON('bookings', bookings); }
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, bookings }) };
      }

      if (body.action === 'save') {
        const s = body.settings || {};
        const clean = {
          siteName: String(s.siteName || DEFAULTS.siteName).slice(0, 80),
          tagline: String(s.tagline || '').slice(0, 160),
          announcement: String(s.announcement || '').slice(0, 200),
          whatsapp: String(s.whatsapp || '').replace(/[^0-9]/g, '').slice(0, 15),
          bookingOpen: !!s.bookingOpen,
          buses: Array.isArray(s.buses) ? s.buses.slice(0, 20).map(b => ({
            route: String(b.route || '').slice(0, 80),
            type: b.type === 'Non-AC' ? 'Non-AC' : 'AC',
            time: String(b.time || '').slice(0, 30),
            fare: String(b.fare || '').slice(0, 30)
          })) : DEFAULTS.buses
        };
        await store.setJSON('settings', clean);
        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, settings: clean }) };
      }

      return { statusCode: 400, headers, body: JSON.stringify({ error: 'unknown action' }) };
    }

    return { statusCode: 405, headers, body: JSON.stringify({ error: 'method not allowed' }) };
  } catch (e) {
    return { statusCode: 500, headers, body: JSON.stringify({ error: String(e && e.message || e) }) };
  }
};
