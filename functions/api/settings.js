// SHAHZADA EXPRESS — Cloudflare Pages Function port of netlify/functions/settings.js
// Storage: Workers KV binding named SHAHZADA (keys: settings, adminpw, ratings, bookings, alerts)
// Same actions/response shapes as the Netlify version; frontend calls /api/settings.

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

async function hash(pw, salt) {
  const data = new TextEncoder().encode(salt + ':' + pw);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}

function randomSalt() {
  return [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

export async function onRequest(context) {
  const { request, env } = context;
  const store = env.SHAHZADA;
  if (!store) return json({ error: 'storage unavailable' }, 500);
  const get = async (key) => store.get(key, 'json');
  const set = async (key, val) => store.put(key, JSON.stringify(val));

  try {
    if (request.method === 'GET') {
      const settings = (await get('settings')) || DEFAULTS;
      const pw = await get('adminpw');
      const ratings = (await get('ratings')) || [];
      return json({ settings, passwordSet: !!pw, ratings: ratings.slice(0, 6) });
    }

    if (request.method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const pw = await get('adminpw');
      const ua = String(request.headers.get('user-agent') || '').slice(0, 120);

      if (body.action === 'alert-open' || body.action === 'alert-login-fail') {
        const alerts = (await get('alerts')) || [];
        alerts.unshift({ type: body.action, time: new Date().toISOString(), ua });
        await set('alerts', alerts.slice(0, 50));
        return json({ ok: true });
      }

      if (body.action === 'rating') {
        const ratings = (await get('ratings')) || [];
        ratings.unshift({ stars: Math.min(5, Math.max(1, parseInt(body.stars) || 5)), name: String(body.name || 'Passenger').slice(0, 40), text: String(body.text || '').slice(0, 200), time: new Date().toISOString() });
        await set('ratings', ratings.slice(0, 50));
        return json({ ok: true, ratings: ratings.slice(0, 6) });
      }

      if (body.action === 'book') {
        const bookings = (await get('bookings')) || [];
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
        const taken = new Set();
        bookings.filter(b => b.route === booking.route && b.date === booking.date && b.status !== 'Cancelled')
          .forEach(b => b.seats.forEach(x => taken.add(x)));
        const clash = booking.seats.filter(x => taken.has(x));
        if (clash.length) return json({ error: 'Seats already booked: ' + clash.join(', ') }, 409);
        bookings.unshift(booking);
        await set('bookings', bookings.slice(0, 500));
        return json({ ok: true, booking });
      }

      if (body.action === 'seats') {
        const bookings = (await get('bookings')) || [];
        const taken = [];
        bookings.filter(b => b.route === body.route && b.date === body.date && b.status !== 'Cancelled')
          .forEach(b => b.seats.forEach(x => taken.push(x)));
        return json({ taken });
      }

      if (body.action === 'check' || body.action === 'cancel') {
        const bookings = (await get('bookings')) || [];
        const b = bookings.find(x => x.code === String(body.code || '').toUpperCase() && x.mobile.replace(/[^0-9]/g, '').endsWith(String(body.mobile || '').replace(/[^0-9]/g, '').slice(-10)));
        if (!b) return json({ error: 'Booking not found' }, 404);
        if (body.action === 'cancel') { b.status = 'Cancelled'; await set('bookings', bookings); }
        return json({ ok: true, booking: b });
      }

      if (body.action === 'setup') {
        if (pw) return json({ error: 'password already set' }, 400);
        if (!body.password || body.password.length < 4) return json({ error: 'password too short' }, 400);
        const salt = randomSalt();
        await set('adminpw', { salt, hash: await hash(body.password, salt) });
        return json({ ok: true });
      }

      if (!pw || (await hash(body.password || '', pw.salt)) !== pw.hash) {
        if (body.action === 'login') {
          const alerts = (await get('alerts')) || [];
          alerts.unshift({ type: 'alert-login-fail', time: new Date().toISOString(), ua });
          await set('alerts', alerts.slice(0, 50));
        }
        return json({ error: 'wrong password' }, 401);
      }

      if (body.action === 'login') {
        const settings = (await get('settings')) || DEFAULTS;
        const alerts = (await get('alerts')) || [];
        const bookings = (await get('bookings')) || [];
        return json({ ok: true, settings, alerts, bookings });
      }

      if (body.action === 'changepassword') {
        if (!body.newPassword || body.newPassword.length < 4) return json({ error: 'new password too short' }, 400);
        const salt2 = randomSalt();
        await set('adminpw', { salt: salt2, hash: await hash(body.newPassword, salt2) });
        return json({ ok: true });
      }

      if (body.action === 'booking-status') {
        const bookings = (await get('bookings')) || [];
        const b = bookings.find(x => x.code === body.code);
        if (b) { b.status = ['Pending', 'Confirmed', 'Cancelled'].includes(body.status) ? body.status : b.status; await set('bookings', bookings); }
        return json({ ok: true, bookings });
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
        await set('settings', clean);
        return json({ ok: true, settings: clean });
      }

      return json({ error: 'unknown action' }, 400);
    }

    return json({ error: 'method not allowed' }, 405);
  } catch (e) {
    return json({ error: String((e && e.message) || e) }, 500);
  }
}
