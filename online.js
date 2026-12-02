"use strict";
const cloud = supabase.createClient(config[0], config[1]);
function checked(r) { if (r.error)
    throw r.error; return r.data; }
async function refresh() {
    const u = checked(await cloud.auth.getUser()).user, m = u.user_metadata || {};
    let p = checked(await cloud.from('ds_perfis').select('*').eq('id', u.id).maybeSingle());
    if (!p) {
        if (!['jogador', 'proprietario'].includes(m.tipo))
            throw Error('Perfil incompleto. Use a opção de completar o perfil na versão anterior.');
        p = checked(await cloud.from('ds_perfis').insert({ id: u.id, nome: m.nome_exibicao, tipo: m.tipo }).select().single());
    }
    const [cs, rs] = await Promise.all([cloud.from('ds_quadras').select('*').order('nome'), cloud.from('ds_reservas').select('*').order('inicio', { ascending: false })]);
    const courts = checked(cs), rows = checked(rs);
    const user = { id: u.id, role: p.tipo === 'proprietario' ? 'owner' : 'player', name: m.nome_completo || p.nome, display: m.nome_exibicao || p.nome, email: u.email, phone: m.telefone || '', confirmed: true };
    db.users = [user];
    db.spaces = courts.map((c) => ({ id: String(c.id), ownerId: c.dono, name: c.bairro, district: c.bairro, address: '', city: '', contact: 'Não informado', description: '' }));
    db.courts = courts.map((c) => ({ id: String(c.id), spaceId: String(c.id), name: c.nome, sport: c.esporte, price: Number(c.preco), open: 8, close: 22, description: '', photo: venueImages[{ 'Futebol': 'c1', 'Vôlei': 'c2', 'Beach tennis': 'c4' }[c.esporte]] }));
    db.bookings = rows.map((r) => { const d = new Date(Date.parse(r.inicio) - 3 * 3600000).toISOString(); return { id: String(r.id), courtId: String(r.quadra), playerId: r.jogador, date: d.slice(0, 10), hour: +d.slice(11, 13), price: Number(r.preco), status: r.estado === 'confirmada' ? 'confirmed' : r.estado === 'temporaria' && Date.parse(r.expira) > Date.now() ? 'temporary' : 'expired', payment: r.estado === 'confirmada' ? 'approved' : 'pending', refund: 'none', reference: 'DS-' + r.id, expiresAt: Date.parse(r.expira) }; });
    session = { id: u.id };
    return user;
}
async function occupied() { const id = selectedCourt, date = detailDate; const rows = checked(await cloud.rpc('ds_ocupados', { q: Number(id), d: date })); if (id === selectedCourt && date === detailDate)
    db.blocks = rows.map((r) => ({ courtId: id, date, hour: new Date(Date.parse(typeof r === 'string' ? r : r.inicio) - 10800000).getUTCHours() })); }
async function cloudStart() { Object.assign(db, { users: [], spaces: [], courts: [], bookings: [], reviews: [], blocks: [], events: [], requests: [], mail: [] }); if (checked(await cloud.auth.getSession()).session) {
    const u = await refresh();
    view = u.role === 'owner' ? 'home' : 'search';
} render(); }
async function cloudSubmit(type, d, f) {
    if (type === 'login') {
        checked(await cloud.auth.signInWithPassword({ email: d.email.trim(), password: d.password }));
        const u = await refresh();
        return go(u.role === 'owner' ? 'home' : 'search');
    }
    if (type === 'register') {
        if (d.password !== d.confirmPassword)
            throw Error('As senhas precisam ser iguais.');
        const tel = d.phone.replace(/\D/g, ''), cnpj = (d.cnpj || '').replace(/\W/g, '');
        if (!/^(55)?\d{10,11}$/.test(tel))
            throw Error('Informe o telefone com DDD.');
        if (d.role === 'owner' && !/^[A-Z0-9]{12}\d{2}$/i.test(cnpj))
            throw Error('Informe o CNPJ com 14 caracteres.');
        const res = checked(await cloud.auth.signUp({ email: d.email.trim(), password: d.password, options: { emailRedirectTo: location.origin + location.pathname, data: { tipo: d.role === 'owner' ? 'proprietario' : 'jogador', nome_completo: d.name, nome_exibicao: d.display, telefone: tel, razao_social: d.company, cnpj } } }));
        if (res.session) {
            const u = await refresh();
            return go(u.role === 'owner' ? 'home' : 'search');
        }
        authMode = 'login';
        render();
        return toast('Confira seu e-mail para confirmar o cadastro.');
    }
    if (type === 'court-online') {
        checked(await cloud.from('ds_quadras').insert({ dono: session.id, nome: d.name.trim(), bairro: d.bairro.trim(), esporte: d.sport, preco: Number(d.price) }));
        await refresh();
        closeModal();
        return go('courts');
    }
    if (type === 'profile') {
        checked(await cloud.auth.updateUser({ data: { nome_exibicao: d.display, telefone: d.phone } }));
        await refresh();
        render();
        return toast('Perfil atualizado.');
    }
}
async function cloudClick(act, b) {
    if (act === 'logout') {
        checked(await cloud.auth.signOut());
        location.replace(location.pathname);
        return;
    }
    if (act === 'detail') {
        selectedCourt = b.dataset.id;
        selectedHour = null;
        detailDate = filters.date;
        await occupied();
        return go('detail');
    }
    if (act === 'reserve') {
        if (selectedHour === null)
            throw Error('Escolha um horário.');
        const id = checked(await cloud.rpc('ds_reservar', { q: Number(selectedCourt), t: detailDate + 'T' + String(selectedHour).padStart(2, '0') + ':00:00-03:00' }));
        activeBooking = String(id);
        await refresh();
        return go('payment');
    }
    if (act === 'payment-result') {
        checked(await cloud.rpc('ds_confirmar_simulacao', { r: Number(b.dataset.id) }));
        await refresh();
        return go('bookings');
    }
    if (act === 'nav') {
        await refresh();
        return go(b.dataset.view);
    }
    if (act === 'court-form') {
        openModal('Cadastrar quadra', '<form data-form="court-online">' + field('name', 'Nome da quadra', '', 'text', 'required minlength="2" maxlength="80"') + field('bairro', 'Bairro', '', 'text', 'required minlength="2" maxlength="80"') + '<div class="field"><label>Esporte<select name="sport"><option>Futebol</option><option>Vôlei</option><option>Beach tennis</option></select></label></div>' + field('price', 'Preço por hora (R$)', '', 'number', 'required min="0.01" step=".01"') + '<div class="error"></div><button class="btn full">Salvar quadra</button></form>');
    }
}
