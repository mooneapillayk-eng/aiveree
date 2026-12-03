// ─── AIVEREE COMMUNITY (Phase 2) ──────────────────────────────────────────────
// Login-gated community backend. Every action requires a signed-in member (the
// community is members-only by design). Ownership and visibility are enforced
// here; author names are denormalised so we never return other members' rows to
// draw a feed. Moderation is report-to-queue (no auto-removal); connections are
// two-way consent.

const { supabase, corsHeaders, requireUser, rateLimit, json, HttpError } = require('./lib/shared');

async function myName(user) {
  try {
    const { data } = await supabase.from('community_profiles').select('name,focus').eq('user_id', user.id).maybeSingle();
    if (data?.name) return { name: data.name, focus: data.focus || '' };
  } catch {}
  return { name: user.user_metadata?.name || 'A member', focus: '' };
}

exports.handler = async (event) => {
  const CORS = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 200, headers: CORS, body: '' };

  try {
    const body = JSON.parse(event.body || '{}');
    const { action } = body;
    const user = await requireUser(event);           // members-only: always required
    const uid = user.id;

    // light write rate limit
    const writeActions = ['profile_save', 'post_create', 'reply_create', 'connection_request', 'connection_respond', 'report_create'];
    if (writeActions.includes(action) && !(await rateLimit(`community:${uid}`, 40, 60 * 1000))) {
      return json(429, CORS, { error: 'Too many actions — please slow down' });
    }

    switch (action) {
      case 'profile_get': {
        const { data } = await supabase.from('community_profiles').select('*').eq('user_id', uid).maybeSingle();
        return json(200, CORS, { profile: data || null });
      }
      case 'profile_save': {
        const row = {
          user_id: uid,
          name: (body.name || '').slice(0, 80),
          focus: (body.focus || '').slice(0, 60),
          working_towards: (body.working_towards || '').slice(0, 600),
          need: (body.need || '').slice(0, 600),
          offer: (body.offer || '').slice(0, 600),
          visibility: body.visibility === 'private' ? 'private' : 'members',
          updated_at: new Date().toISOString(),
        };
        const { data, error } = await supabase.from('community_profiles').upsert(row, { onConflict: 'user_id' }).select().single();
        if (error) throw error;
        return json(200, CORS, { profile: data });
      }

      case 'posts_list': {
        const type = body.post_type === 'ask' ? 'ask' : 'story';
        let q = supabase.from('community_posts').select('*').eq('type', type).eq('status', 'visible').order('created_at', { ascending: false }).limit(60);
        if (body.mine) q = q.eq('user_id', uid);
        if (body.category && !['All', 'Saved'].includes(body.category)) q = q.eq('category', body.category);
        const { data } = await q;
        return json(200, CORS, { posts: data || [] });
      }
      case 'post_create': {
        if (!body.title || !body.body) return json(400, CORS, { error: 'title and body required' });
        const who = await myName(user);
        const row = {
          user_id: uid, author_name: who.name, author_focus: who.focus,
          type: body.post_type === 'ask' ? 'ask' : 'story',
          category: (body.category || '').slice(0, 40),
          title: (body.title || '').slice(0, 160),
          body: (body.body || '').slice(0, 4000),
          lesson: (body.lesson || '').slice(0, 1000),
          next_step: (body.next_step || '').slice(0, 300),
          need: (body.need || '').slice(0, 600),
        };
        const { data, error } = await supabase.from('community_posts').insert(row).select().single();
        if (error) throw error;
        return json(200, CORS, { post: data });
      }
      case 'post_get': {
        const { data: post } = await supabase.from('community_posts').select('*').eq('id', body.id).maybeSingle();
        if (!post || post.status !== 'visible') return json(404, CORS, { error: 'not found' });
        const { data: replies } = await supabase.from('community_replies').select('author_name,body,created_at,user_id').eq('post_id', body.id).order('created_at', { ascending: true }).limit(100);
        return json(200, CORS, { post, replies: replies || [], is_mine: post.user_id === uid });
      }
      case 'post_delete': {
        const { data: post } = await supabase.from('community_posts').select('user_id').eq('id', body.id).maybeSingle();
        if (!post) return json(404, CORS, { error: 'not found' });
        if (post.user_id !== uid) return json(403, CORS, { error: 'not yours' });
        await supabase.from('community_posts').delete().eq('id', body.id);
        return json(200, CORS, { deleted: true });
      }
      case 'reply_create': {
        if (!body.post_id || !body.body) return json(400, CORS, { error: 'post_id and body required' });
        const who = await myName(user);
        const { data, error } = await supabase.from('community_replies').insert({ post_id: body.post_id, user_id: uid, author_name: who.name, body: (body.body || '').slice(0, 1400) }).select().single();
        if (error) throw error;
        return json(200, CORS, { reply: data });
      }

      case 'people_list': {
        let q = supabase.from('community_profiles').select('user_id,name,focus,working_towards,offer,need').eq('visibility', 'members').neq('user_id', uid).not('name', 'is', null).order('updated_at', { ascending: false }).limit(60);
        if (body.focus && body.focus !== 'All') q = q.eq('focus', body.focus);
        let { data } = await q;
        data = data || [];
        const search = (body.q || '').toLowerCase().trim();
        if (search) data = data.filter(p => `${p.name} ${p.offer} ${p.need} ${p.working_towards}`.toLowerCase().includes(search));
        return json(200, CORS, { people: data.map(p => ({ person_id: p.user_id, name: p.name, focus: p.focus, working_towards: p.working_towards, offer: p.offer, need: p.need })) });
      }
      case 'connection_request': {
        if (!body.to_user) return json(400, CORS, { error: 'to_user required' });
        if (body.to_user === uid) return json(400, CORS, { error: 'cannot connect with yourself' });
        const who = await myName(user);
        const { data, error } = await supabase.from('community_connections').insert({ from_user: uid, from_name: who.name, to_user: body.to_user, message: (body.message || '').slice(0, 800), format: (body.format || '').slice(0, 60), status: 'requested' }).select().single();
        if (error) throw error;
        return json(200, CORS, { connection: data });
      }
      case 'connection_list': {
        const { data: incoming } = await supabase.from('community_connections').select('*').eq('to_user', uid).order('created_at', { ascending: false }).limit(50);
        const { data: outgoing } = await supabase.from('community_connections').select('*').eq('from_user', uid).order('created_at', { ascending: false }).limit(50);
        return json(200, CORS, { incoming: incoming || [], outgoing: outgoing || [] });
      }
      case 'connection_respond': {
        const decision = body.decision === 'accepted' ? 'accepted' : 'declined';
        const { data: c } = await supabase.from('community_connections').select('to_user').eq('id', body.id).maybeSingle();
        if (!c) return json(404, CORS, { error: 'not found' });
        if (c.to_user !== uid) return json(403, CORS, { error: 'not yours to answer' });
        await supabase.from('community_connections').update({ status: decision }).eq('id', body.id);
        return json(200, CORS, { status: decision });
      }

      case 'saves_list': {
        const { data } = await supabase.from('community_saves').select('item_id,kind').eq('user_id', uid).limit(300);
        return json(200, CORS, { saves: (data || []).map(s => s.item_id) });
      }
      case 'save_toggle': {
        if (!body.item_id) return json(400, CORS, { error: 'item_id required' });
        const { data: exists } = await supabase.from('community_saves').select('item_id').eq('user_id', uid).eq('item_id', body.item_id).maybeSingle();
        if (exists) { await supabase.from('community_saves').delete().eq('user_id', uid).eq('item_id', body.item_id); return json(200, CORS, { saved: false }); }
        await supabase.from('community_saves').insert({ user_id: uid, item_id: body.item_id, kind: body.kind === 'session' ? 'session' : 'post' });
        return json(200, CORS, { saved: true });
      }

      case 'report_create': {
        await supabase.from('community_reports').insert({ reporter: uid, post_id: body.post_id || null, reason: (body.reason || '').slice(0, 120), detail: (body.detail || '').slice(0, 1000) });
        return json(200, CORS, { reported: true });
      }

      default:
        return json(400, CORS, { error: 'unknown action' });
    }
  } catch (e) {
    if (e instanceof HttpError) return json(e.status, CORS, { error: e.message });
    console.error('community error:', e.message);
    return json(500, CORS, { error: e.message });
  }
};
