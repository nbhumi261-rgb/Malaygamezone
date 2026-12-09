import React, { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowUpDown, Camera, CircleAlert, Download, Eye, LoaderCircle, Pencil, Plus, Printer, Search, Users, Wallet } from 'lucide-react';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { buildPlayerSummaries, getSessionGameDetails } from '../playerUtils';
import { createInvoicePdf } from '../invoicePdf';

const API_BASE = 'http://localhost:3001/api';
const EMPTY_PLAYER = { name: '', photoUrl: '', phone: '', email: '', team: '', joinedAt: '', notes: '' };
const currency = amount => `₹${(Number(amount) || 0).toFixed(2)}`;
const dateLabel = value => {
  if (!value) return 'Date not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
};
const dateTimeLabel = value => {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Invalid date' : date.toLocaleString();
};

async function downloadInvoice(invoice) {
  const pdf = createInvoicePdf(invoice);
  if (Capacitor.isNativePlatform()) {
    let binary = '';
    pdf.forEach(byte => { binary += String.fromCharCode(byte); });
    const { uri } = await Filesystem.writeFile({
      path: `${invoice.invoiceNumber || 'invoice'}.pdf`,
      data: window.btoa(binary),
      directory: Directory.Cache
    });
    await Share.share({ title: invoice.invoiceNumber || 'Invoice', url: uri });
    return;
  }

  const blob = new Blob([pdf], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${invoice.invoiceNumber || 'invoice'}.pdf`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function printInvoice(invoice) {
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[character]));
  const charges = (invoice.charges || []).map(charge =>
    `<tr><td>${escapeHtml(charge.description)}</td><td>INR ${Number(charge.amount || 0).toFixed(2)}</td></tr>`
  ).join('');
  const popup = window.open('', '_blank');
  if (!popup) throw new Error('Allow pop-ups to print this invoice.');
  popup.document.write(`<!doctype html><html><head><title>${escapeHtml(invoice.invoiceNumber)}</title><style>
    body{font:14px Arial,sans-serif;color:#222;max-width:760px;margin:40px auto;padding:0 24px}
    h1{margin-bottom:4px}small,.muted{color:#666}table{width:100%;border-collapse:collapse;margin:24px 0}
    td{padding:10px 4px;border-bottom:1px solid #ddd}td:last-child{text-align:right}
    .total{font-size:20px;font-weight:bold}.meta{line-height:1.7}
    @media print{body{margin:0 auto}}
  </style></head><body>
    <h1>${escapeHtml(invoice.business?.name || 'GameZone')}</h1>
    <small>Invoice ${escapeHtml(invoice.invoiceNumber)}</small>
    <div class="meta"><p><b>Player:</b> ${escapeHtml(invoice.player?.name || 'Guest')}<br>
    ${escapeHtml(invoice.player?.phone || '')}<br><b>Date:</b> ${escapeHtml(dateTimeLabel(invoice.invoiceDate))}</p>
    <p><b>Session:</b> ${escapeHtml(invoice.session?.activityName || 'Game session')} · ${escapeHtml(invoice.session?.stationName || '')}<br>
    <b>Start:</b> ${escapeHtml(dateTimeLabel(invoice.session?.startTime))}<br>
    <b>End:</b> ${escapeHtml(dateTimeLabel(invoice.session?.endTime))}<br>
    <b>Duration:</b> ${escapeHtml(invoice.session?.durationMinutes ?? 0)} minutes</p></div>
    <table><tbody>${charges}<tr><td>Discount</td><td>INR ${Number(invoice.discount || 0).toFixed(2)}</td></tr>
    <tr><td>Tax</td><td>INR ${Number(invoice.tax || 0).toFixed(2)}</td></tr>
    <tr class="total"><td>Total</td><td>INR ${Number(invoice.total || 0).toFixed(2)}</td></tr>
    <tr><td>Paid · ${escapeHtml(invoice.paymentStatus || 'unknown')}</td><td>INR ${Number(invoice.paidAmount || 0).toFixed(2)}</td></tr>
    <tr><td>Balance due</td><td>INR ${Number(invoice.balanceDue || 0).toFixed(2)}</td></tr></tbody></table>
    <p class="muted">Payment method: ${escapeHtml(invoice.paymentMethod || 'cash')}</p>
  </body></html>`);
  popup.document.close();
  popup.focus();
  popup.print();
}

async function requestJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status})`);
  return data;
}

export default function PlayerCenter({ initialView = 'players', onBack }) {
  const [view, setView] = useState(initialView);
  const [listView, setListView] = useState(initialView);
  const [players, setPlayers] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [selectedId, setSelectedId] = useState(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editingPlayer, setEditingPlayer] = useState(null);
  const [form, setForm] = useState(EMPTY_PLAYER);
  const [saving, setSaving] = useState(false);
  const [invoices, setInvoices] = useState([]);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [selectedInvoiceId, setSelectedInvoiceId] = useState(null);
  const [invoiceError, setInvoiceError] = useState('');
  const [payNowSession, setPayNowSession] = useState(null);
  const [payNowMethod, setPayNowMethod] = useState('cash');
  const [payingSessionId, setPayingSessionId] = useState(null);
  const [paymentActionError, setPaymentActionError] = useState('');

  const loadData = async () => {
    setLoading(true);
    setError('');
    try {
      const [playerRows, sessionRows] = await Promise.all([
        requestJson(`${API_BASE}/players`),
        requestJson(`${API_BASE}/sessions/all`)
      ]);
      setPlayers(playerRows);
      setSessions(sessionRows);
    } catch (loadError) {
      setError(loadError.message || 'Unable to load player records.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { loadData(); }, []);

  useEffect(() => {
    if (view !== 'dossier' || !selectedId) return undefined;
    let active = true;
    setInvoices([]);
    setSelectedInvoiceId(null);
    setInvoiceError('');
    setInvoiceLoading(true);
    requestJson(`${API_BASE}/players/${selectedId}/invoices`)
      .then(rows => {
        if (active) setInvoices(rows);
      })
      .catch(loadError => {
        if (active) setInvoiceError(loadError.message || 'Unable to load invoices.');
      })
      .finally(() => {
        if (active) setInvoiceLoading(false);
      });
    return () => { active = false; };
  }, [view, selectedId]);

  const summaries = useMemo(() => buildPlayerSummaries(players, sessions), [players, sessions]);
  const selectedPlayer = summaries.find(player => player.id === selectedId);
  const playerGameRecords = selectedPlayer
    ? selectedPlayer.history.flatMap(session => getSessionGameDetails(session).map((game, index) => ({
      ...game,
      sessionId: session.id,
      index,
      activityDate: session.activityDate,
      stationName: session.stationName || session.stationId || 'Game station'
    })))
    : [];
  const playerGames = playerGameRecords.filter(game => !game.isAdjustment);
  const totalSpend = selectedPlayer
    ? selectedPlayer.history.reduce((total, session) => total + (Number(session.totalCost) || 0), 0)
    : 0;
  const playTimeMinutes = playerGames.reduce((total, game) => total + (game.durationMinutes || 0), 0);
  const playTimeLabel = `${String(Math.floor(playTimeMinutes / 60)).padStart(2, '0')}:${String(Math.floor(playTimeMinutes % 60)).padStart(2, '0')}`;
  const filteredPlayers = summaries.filter(player => {
    const searchText = `${player.name} ${player.phone} ${player.email} ${player.team}`.toLocaleLowerCase();
    return searchText.includes(query.trim().toLocaleLowerCase());
  });
  const grandTotal = summaries.reduce((total, player) => total + player.totalOutstanding, 0);

  const openNewPlayer = () => {
    setForm({ ...EMPTY_PLAYER, joinedAt: new Date().toISOString().slice(0, 10) });
    setEditingPlayer({ id: null });
  };

  const openEditPlayer = player => {
    setForm({
      name: player.name || '',
      photoUrl: player.photoUrl || '',
      phone: player.phone || '',
      email: player.email || '',
      team: player.team || '',
      joinedAt: player.joinedAt || '',
      notes: player.notes || ''
    });
    setEditingPlayer(player);
  };

  const savePlayer = async event => {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const isEditing = Boolean(editingPlayer.id);
      await requestJson(
        isEditing ? `${API_BASE}/players/${editingPlayer.id}` : `${API_BASE}/players`,
        {
          method: isEditing ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(form)
        }
      );
      setEditingPlayer(null);
      await loadData();
    } catch (saveError) {
      setError(saveError.message || 'Unable to save player details.');
    } finally {
      setSaving(false);
    }
  };

  const recordPayment = async event => {
    event.preventDefault();
    if (!payNowSession) return;
    setPayingSessionId(payNowSession.id);
    setPaymentActionError('');
    try {
      await requestJson(`${API_BASE}/sessions/${payNowSession.id}/update-payment`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ newPaymentMethod: payNowMethod })
      });
      setPayNowSession(null);
      await loadData();
    } catch (paymentError) {
      setPaymentActionError(paymentError.message || 'Unable to record payment.');
    } finally {
      setPayingSessionId(null);
    }
  };

  const showDossier = player => {
    setListView(view);
    setSelectedId(player.id);
    setView('dossier');
  };

  const switchView = nextView => {
    setView(nextView);
    setListView(nextView);
    setSelectedId(null);
    setQuery('');
  };

  const runInvoiceAction = async action => {
    try {
      await action();
    } catch (actionError) {
      setInvoiceError(actionError.message || 'Unable to open the invoice.');
    }
  };

  return (
    <main className="p-4 sm:p-8 max-w-7xl mx-auto min-h-screen">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <button onClick={view === 'dossier' ? () => setView(listView) : onBack} className="rounded-xl border border-dark-700 p-2 text-gray-300 hover:text-white" aria-label="Back">
            <ArrowLeft size={20} />
          </button>
          <div>
            <h1 className="text-2xl sm:text-3xl font-bold text-white">
              {view === 'dossier' ? (selectedPlayer?.name || 'Player dossier') : view === 'unpaid' ? 'All-Time Unpaid Balances' : 'Player Dossiers'}
            </h1>
            <p className="text-sm text-gray-400 mt-1">Player profiles and session records</p>
          </div>
        </div>
        {view !== 'dossier' && (
          <div className="flex gap-2">
            <button onClick={() => switchView('players')} className={`px-3 py-2 rounded-lg text-sm font-semibold ${view === 'players' ? 'bg-accent-blue text-white' : 'bg-dark-800 text-gray-300'}`}>
              <Users size={15} className="inline mr-2" />Players
            </button>
            <button onClick={() => switchView('unpaid')} className={`px-3 py-2 rounded-lg text-sm font-semibold ${view === 'unpaid' ? 'bg-yellow-500 text-dark-900' : 'bg-dark-800 text-gray-300'}`}>
              <Wallet size={15} className="inline mr-2" />Unpaid
            </button>
          </div>
        )}
      </header>

      {error && (
        <div role="alert" className="mb-5 flex items-center justify-between rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-red-300">
          <span className="flex items-center gap-2"><CircleAlert size={18} />{error}</span>
          <button onClick={loadData} className="text-sm underline">Retry</button>
        </div>
      )}

      {view === 'dossier' && selectedPlayer ? (
        <section>
          <div className="glass-panel rounded-2xl p-5 sm:p-7 mb-6">
            <div className="flex flex-col sm:flex-row gap-5 items-start">
              {selectedPlayer.photoUrl
                ? <img src={selectedPlayer.photoUrl} alt="" className="w-24 h-24 rounded-2xl object-cover bg-dark-900" />
                : <div className="w-24 h-24 rounded-2xl bg-dark-700 flex items-center justify-center text-gray-500"><Users size={34} /></div>}
              <div className="flex-1">
                <h2 className="text-2xl font-bold">{selectedPlayer.name}</h2>
                <p className="text-gray-400 mt-1">{selectedPlayer.team || 'No team recorded'}{selectedPlayer.joinedAt ? ` · Joined ${dateLabel(selectedPlayer.joinedAt)}` : ''}</p>
                <div className="flex flex-wrap gap-x-5 gap-y-1 mt-3 text-sm text-gray-300">
                  {selectedPlayer.phone && <span>{selectedPlayer.phone}</span>}
                  {selectedPlayer.email && <span>{selectedPlayer.email}</span>}
                </div>
                {selectedPlayer.notes && <p className="text-sm text-gray-400 mt-3 whitespace-pre-wrap">{selectedPlayer.notes}</p>}
              </div>
              <button onClick={() => openEditPlayer(selectedPlayer)} className="rounded-lg border border-dark-600 px-3 py-2 text-sm text-gray-200 hover:border-accent-blue">
                <Pencil size={14} className="inline mr-2" />Edit details
              </button>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 mt-6">
              <SummaryCard label="Recorded visits" value={selectedPlayer.history.length} />
              <SummaryCard label="Games played" value={`${playerGames.length} Matches`} />
              <SummaryCard label="Playtime" value={playTimeLabel} />
              <SummaryCard label="Total spend" value={currency(totalSpend)} />
              <SummaryCard label="Paid" value={currency(selectedPlayer.totalPaid)} />
              <SummaryCard label="Outstanding" value={currency(selectedPlayer.totalOutstanding)} accent="text-yellow-400" />
            </div>
          </div>
          <div className="mb-7">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-bold">Games breakdown</h2>
              <span className="text-xs text-gray-500">{playerGames.length} record{playerGames.length === 1 ? '' : 's'}</span>
            </div>
            {playerGames.length ? (
              <div className="glass-panel divide-y divide-dark-700 rounded-xl px-4">
                {playerGameRecords.map(game => (
                  <div key={`${game.sessionId}-game-${game.index}`} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
                    <div>
                      <p className={`font-medium ${game.isAdjustment ? 'text-gray-400' : 'text-gray-200'}`}>
                        {game.isAdjustment ? game.name : `${game.stationName} [${game.name}]`}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        {dateLabel(game.activityDate)}
                        {game.durationMinutes !== null && ` · ${Math.round(game.durationMinutes)} min`}
                        {game.amount === null && ' · Charge not individually recorded'}
                      </p>
                    </div>
                    {game.amount !== null && <span className="font-bold text-cyan-400">{currency(game.amount)}</span>}
                  </div>
                ))}
              </div>
            ) : <EmptyState message="No game sessions are recorded for this player yet." />}
          </div>
          <div className="mb-7">
            <h2 className="text-lg font-bold mb-3">Bills / Invoices</h2>
            {invoiceLoading ? (
              <div className="glass-panel rounded-xl p-5 text-gray-400"><LoaderCircle className="animate-spin inline mr-2" size={17} />Loading invoices…</div>
            ) : invoiceError ? (
              <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-red-300">{invoiceError}</div>
            ) : invoices.length ? (
              <div className="space-y-3">
                {invoices.map(invoice => (
                  <article key={invoice.id} className="glass-panel rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h3 className="font-semibold">{invoice.invoiceNumber}</h3>
                      <p className="text-xs text-gray-400 mt-1">{dateLabel(invoice.invoiceDate)} · {invoice.paymentStatus}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span className="font-bold">{currency(invoice.total)}</span>
                      <button onClick={() => setSelectedInvoiceId(selectedInvoiceId === invoice.id ? null : invoice.id)} className="rounded-lg border border-dark-600 px-3 py-2 text-sm text-gray-200 hover:border-accent-blue">
                        <Eye size={14} className="inline mr-1" />{selectedInvoiceId === invoice.id ? 'Hide' : 'View'}
                      </button>
                      <button onClick={() => runInvoiceAction(() => downloadInvoice(invoice))} className="rounded-lg border border-dark-600 px-3 py-2 text-sm text-gray-200 hover:border-accent-blue" aria-label={`Download ${invoice.invoiceNumber} PDF`}>
                        <Download size={14} className="inline mr-1" />PDF
                      </button>
                      <button onClick={() => runInvoiceAction(() => printInvoice(invoice))} className="rounded-lg border border-dark-600 px-3 py-2 text-sm text-gray-200 hover:border-accent-blue" aria-label={`Print ${invoice.invoiceNumber}`}>
                        <Printer size={14} className="inline mr-1" />Print
                      </button>
                    </div>
                    {selectedInvoiceId === invoice.id && (
                      <div className="w-full border-t border-dark-700 pt-3 text-sm">
                        <div className="grid sm:grid-cols-2 gap-2 text-gray-300">
                          <p><span className="text-gray-500">Player:</span> {invoice.player?.name || 'Guest'}{invoice.player?.phone ? ` · ${invoice.player.phone}` : ''}</p>
                          <p><span className="text-gray-500">Payment:</span> {invoice.paymentStatus} · {invoice.paymentMethod}</p>
                          <p><span className="text-gray-500">Session start:</span> {dateTimeLabel(invoice.session?.startTime)}</p>
                          <p><span className="text-gray-500">Session end:</span> {dateTimeLabel(invoice.session?.endTime)}</p>
                          <p><span className="text-gray-500">Duration:</span> {invoice.session?.durationMinutes ?? 'Not recorded'} minutes</p>
                        </div>
                        <div className="mt-3 divide-y divide-dark-700">
                          {(invoice.charges || []).map((charge, index) => (
                            <div key={`${invoice.id}-charge-${index}`} className="flex justify-between gap-3 py-2">
                              <span>{charge.description}</span><span>{currency(charge.amount)}</span>
                            </div>
                          ))}
                          <div className="flex justify-between py-2 text-xs text-gray-400"><span>Discount</span><span>{currency(invoice.discount)}</span></div>
                          <div className="flex justify-between py-2 text-xs text-gray-400"><span>Tax</span><span>{currency(invoice.tax)}</span></div>
                          <div className="flex justify-between py-2 font-bold"><span>Total · Balance due {currency(invoice.balanceDue)}</span><span>{currency(invoice.total)}</span></div>
                        </div>
                      </div>
                    )}
                  </article>
                ))}
              </div>
            ) : <EmptyState message="No invoices have been issued for this player yet." />}
          </div>
          <h2 className="text-lg font-bold mb-3">All game & payment history</h2>
          {selectedPlayer.history.length ? (
            <div className="space-y-3">
              {selectedPlayer.history.map(session => (
                <article key={session.id} className="glass-panel rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-semibold">{session.activityName || (session.stationId === 'cafe' ? 'Cafeteria order' : 'Game session')}</h3>
                    <p className="text-xs text-gray-400 mt-1">
                      {dateLabel(session.activityDate)}
                      {session.startTime ? ` · ${dateTimeLabel(session.startTime)}` : ''}
                      {session.endTime ? ` – ${dateTimeLabel(session.endTime)}` : ''}
                      {session.stationId ? ` · ${session.stationId}` : ''}
                      {session.paymentMethod ? ` · ${session.paymentMethod.toUpperCase()}` : ''}
                    </p>
                    {session.stationId !== 'cafe' && session.activityId !== 'a_snack' && (
                      <div className="mt-2">
                        <p className="text-xs font-semibold uppercase tracking-wide text-gray-500">Games played</p>
                        <ul className="mt-1 space-y-1">
                          {getSessionGameDetails(session).map((game, index) => (
                            <li key={`${session.id}-game-${index}`} className="text-sm text-gray-300">
                              {game.name}
                              {game.durationMinutes !== null && ` · ${Math.round(game.durationMinutes)} min`}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {session.itemsSummary && <p className="text-sm text-gray-400 mt-1">{session.itemsSummary}</p>}
                  </div>
                  <div className="flex gap-5 text-sm sm:text-right">
                    <div><p className="text-gray-500 text-xs">Paid</p><p className="font-semibold text-accent-green">{currency(session.paidAmount)}</p></div>
                    <div><p className="text-gray-500 text-xs">Outstanding</p><p className="font-semibold text-yellow-400">{currency(session.outstandingAmount)}</p></div>
                    <div><p className="text-gray-500 text-xs">Total</p><p className="font-semibold">{currency(session.totalCost)}</p></div>
                  </div>
                </article>
              ))}
            </div>
          ) : <EmptyState message="No activity or payment records are linked to this player yet." />}
        </section>
      ) : view !== 'dossier' ? (
        <>
          <div className="flex flex-col sm:flex-row gap-3 mb-5">
            <label className="relative flex-1">
              <Search size={17} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500" />
              <input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name, phone, email or team" className="w-full rounded-xl border border-dark-700 bg-dark-800 py-3 pl-10 pr-3 text-white outline-none focus:border-accent-blue" />
            </label>
            {view === 'players' && <button onClick={openNewPlayer} className="rounded-xl bg-accent-green px-4 py-3 font-bold text-dark-900"><Plus size={17} className="inline mr-2" />Add player</button>}
          </div>

          {view === 'unpaid' && (
            <div className="glass-panel rounded-2xl p-5 mb-5 flex flex-wrap justify-between items-center gap-3">
              <div><p className="text-sm text-gray-400">Grand total outstanding</p><p className="text-3xl font-bold text-yellow-400">{currency(grandTotal)}</p></div>
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-xs text-gray-500"><ArrowUpDown size={14} className="inline mr-1" />Sorted by highest unpaid amount</p>
              </div>
            </div>
          )}
          {view === 'unpaid' && paymentActionError && (
            <p role="alert" className="mb-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300">{paymentActionError}</p>
          )}

          {loading ? (
            <div className="py-16 text-center text-gray-400"><LoaderCircle className="animate-spin inline mr-2" size={20} />Loading records…</div>
          ) : filteredPlayers.length === 0 ? (
            <EmptyState message={players.length ? 'No players match your search.' : 'No player records yet. Add a player to create the first dossier.'} />
          ) : view === 'players' ? (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredPlayers.map(player => (
                <button key={player.id} onClick={() => showDossier(player)} className="glass-panel rounded-2xl p-4 text-left hover:border-accent-blue transition-colors">
                  <div className="flex items-center gap-3">
                    {player.photoUrl ? <img src={player.photoUrl} alt="" className="w-12 h-12 rounded-xl object-cover" /> : <div className="w-12 h-12 rounded-xl bg-dark-700 flex items-center justify-center"><Users size={19} className="text-gray-400" /></div>}
                    <div className="min-w-0 flex-1"><p className="font-bold truncate">{player.name}</p><p className="text-xs text-gray-400 truncate">{player.team || player.phone || 'Player profile'}</p></div>
                    <span className={`text-xs font-bold ${player.totalOutstanding ? 'text-yellow-400' : 'text-accent-green'}`}>{currency(player.totalOutstanding)}</span>
                  </div>
                  <p className="mt-4 text-xs text-gray-500">{player.history.length} recorded {player.history.length === 1 ? 'visit' : 'visits'}</p>
                </button>
              ))}
            </div>
          ) : (
            <div className="overflow-x-auto glass-panel rounded-2xl">
              <table className="w-full text-left min-w-[620px]">
                <thead><tr className="text-xs uppercase tracking-wide text-gray-500 border-b border-dark-700"><th className="p-4">Player</th><th className="p-4">Unpaid total</th><th className="p-4">Unpaid records</th><th className="p-4">Details</th></tr></thead>
                <tbody className="divide-y divide-dark-700/60">
                  {filteredPlayers.map(player => {
                    const unpaid = player.history.filter(session => session.outstandingAmount > 0);
                    return <tr key={player.id} className="hover:bg-dark-700/30">
                      <td className="p-4"><button onClick={() => showDossier(player)} className="font-semibold hover:text-accent-blue">{player.name}</button><p className="text-xs text-gray-500">{player.phone || 'No phone recorded'}</p></td>
                      <td className={`p-4 font-bold ${player.totalOutstanding ? 'text-yellow-400' : 'text-gray-400'}`}>{currency(player.totalOutstanding)}{!player.totalOutstanding && <span className="block text-xs font-normal text-accent-green">No unpaid balance</span>}</td>
                      <td className="p-4 text-sm text-gray-300">{unpaid.length ? `${unpaid.length} ${unpaid.length === 1 ? 'record' : 'records'}` : '—'}</td>
                      <td className="p-4">{unpaid.length > 0 && <div className="space-y-2">{unpaid.map(record => (
                        <div key={record.id} className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="text-gray-400">{dateLabel(record.activityDate)} · {record.activityName || 'Session'} · <span className="text-yellow-400">{currency(record.outstandingAmount)}</span></span>
                          <button
                            onClick={() => {
                              setPayNowSession({ ...record, playerName: player.name });
                              setPayNowMethod('cash');
                              setPaymentActionError('');
                            }}
                            disabled={payingSessionId === record.id}
                            className="rounded-md border border-accent-green/40 px-2 py-1 font-semibold text-accent-green hover:bg-accent-green/10 disabled:opacity-50"
                          >
                            Pay Now
                          </button>
                        </div>
                      ))}</div>}</td>
                    </tr>;
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <EmptyState message="This player record could not be found." />
      )}

      {payNowSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <form onSubmit={recordPayment} className="w-full max-w-md rounded-2xl border border-dark-700 bg-dark-800 p-5 sm:p-6 shadow-2xl">
            <h2 className="text-xl font-bold">Pay unpaid session</h2>
            <p className="mt-2 text-sm text-gray-400">
              {payNowSession.playerName} · {payNowSession.activityName || 'Session'}
            </p>
            <p className="mt-4 text-3xl font-bold text-yellow-400">{currency(payNowSession.outstandingAmount)}</p>
            <fieldset className="mt-5">
              <legend className="mb-2 text-sm text-gray-400">Choose payment method</legend>
              <div className="grid grid-cols-2 gap-3">
                {[
                  { value: 'cash', label: 'Cash' },
                  { value: 'gpay', label: 'GPay' }
                ].map(method => (
                  <button
                    key={method.value}
                    type="button"
                    disabled={payingSessionId === payNowSession.id}
                    onClick={() => setPayNowMethod(method.value)}
                    aria-pressed={payNowMethod === method.value}
                    className={`rounded-xl border px-4 py-3 font-semibold ${
                      payNowMethod === method.value
                        ? 'border-accent-green bg-accent-green/10 text-accent-green'
                        : 'border-dark-600 text-gray-300'
                    }`}
                  >
                    {method.label}
                  </button>
                ))}
              </div>
            </fieldset>
            {paymentActionError && <p role="alert" className="mt-4 text-sm text-red-300">{paymentActionError}</p>}
            <div className="mt-6 flex justify-end gap-3">
              <button
                type="button"
                disabled={payingSessionId === payNowSession.id}
                onClick={() => setPayNowSession(null)}
                className="rounded-lg border border-dark-600 px-4 py-2 text-gray-300 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={payingSessionId === payNowSession.id}
                className="rounded-lg bg-accent-green px-5 py-2 font-bold text-dark-900 disabled:opacity-50"
              >
                {payingSessionId === payNowSession.id ? 'Processing…' : 'Pay'}
              </button>
            </div>
          </form>
        </div>
      )}

      {editingPlayer && (
        <div className="fixed inset-0 z-50 bg-black/70 p-4 flex items-center justify-center">
          <form onSubmit={savePlayer} className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl border border-dark-700 bg-dark-800 p-5 sm:p-6">
            <h2 className="text-xl font-bold mb-5">{editingPlayer.id ? 'Edit player details' : 'Add player'}</h2>
            <div className="grid sm:grid-cols-2 gap-3">
              <FormField label="Name *" value={form.name} onChange={value => setForm({ ...form, name: value })} required />
              <FormField label="Phone" value={form.phone} onChange={value => setForm({ ...form, phone: value })} type="tel" />
              <FormField label="Email" value={form.email} onChange={value => setForm({ ...form, email: value })} type="email" />
              <FormField label="Team" value={form.team} onChange={value => setForm({ ...form, team: value })} />
              <FormField label="Join date" value={form.joinedAt} onChange={value => setForm({ ...form, joinedAt: value })} type="date" />
              <FormField label="Photo URL" value={form.photoUrl} onChange={value => setForm({ ...form, photoUrl: value })} type="url" />
            </div>
            {form.photoUrl && <p className="text-xs text-gray-500 mt-2"><Camera size={13} className="inline mr-1" />Photo is displayed from the provided URL.</p>}
            <label className="block text-sm text-gray-400 mt-4">Notes<textarea value={form.notes} onChange={event => setForm({ ...form, notes: event.target.value })} rows={3} className="mt-1 w-full resize-y rounded-xl border border-dark-700 bg-dark-900 p-3 text-white outline-none focus:border-accent-blue" /></label>
            <div className="mt-5 flex justify-end gap-2">
              {error && <p role="alert" className="mr-auto self-center text-sm text-red-300">{error}</p>}
              <button type="button" onClick={() => setEditingPlayer(null)} className="rounded-lg border border-dark-600 px-4 py-2 text-gray-300">Cancel</button>
              <button disabled={saving} className="rounded-lg bg-accent-green px-5 py-2 font-bold text-dark-900 disabled:opacity-50">{saving ? 'Saving…' : 'Save player'}</button>
            </div>
          </form>
        </div>
      )}
    </main>
  );
}

function SummaryCard({ label, value, accent = '' }) {
  return <div className="rounded-xl bg-dark-900/70 p-4"><p className="text-xs text-gray-500">{label}</p><p className={`mt-1 text-xl font-bold ${accent}`}>{value}</p></div>;
}

function EmptyState({ message }) {
  return <div className="glass-panel rounded-2xl py-14 px-5 text-center text-gray-400">{message}</div>;
}

function FormField({ label, value, onChange, type = 'text', required = false }) {
  return <label className="block text-sm text-gray-400">{label}<input type={type} required={required} value={value} onChange={event => onChange(event.target.value)} className="mt-1 w-full rounded-xl border border-dark-700 bg-dark-900 p-3 text-white outline-none focus:border-accent-blue" /></label>;
}
