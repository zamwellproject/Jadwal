import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, UserPlus, RefreshCw, ShieldCheck, UserRound, UserX } from 'lucide-react';
import { api, type ManagedUser } from './api';

export default function AdminPanel({ token, onBack }: { token: string; onBack: () => void }) {
  const [users,setUsers]=useState<ManagedUser[]>([]);
  const [username,setUsername]=useState('');
  const [displayName,setDisplayName]=useState('');
  const [password,setPassword]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [notice,setNotice]=useState('');
  const load=async()=>{const result=await api.adminUsers(token);setUsers(result.users);};
  useEffect(()=>{load().catch(e=>setError((e as Error).message));},[token]);
  const create=async(e:FormEvent)=>{e.preventDefault();setBusy(true);setError('');setNotice('');try{await api.adminCreateUser(token,username,password,displayName);setUsername('');setDisplayName('');setPassword('');setNotice('Akun pengguna berhasil dibuat. Sampaikan username dan password sementara secara aman.');await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  const toggle=async(u:ManagedUser)=>{if(u.role==='admin')return;setBusy(true);setError('');try{await api.adminSetUserStatus(token,u.user_id,u.status==='active'?'inactive':'active');await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  const reset=async(u:ManagedUser)=>{const next=window.prompt('Masukkan password sementara baru (minimal 12 karakter). Password tidak akan ditampilkan lagi setelah disimpan.');if(!next)return;if(next.length<12){setError('Password minimal 12 karakter.');return;}setBusy(true);setError('');setNotice('');try{await api.adminResetPassword(token,u.user_id,next);setNotice('Password berhasil direset. Berikan password baru melalui kanal yang aman.');await load();}catch(e){setError((e as Error).message);}finally{setBusy(false);}};
  return <main className="content admin-content">
    <button className="secondary" onClick={onBack}><ArrowLeft size={15}/> Kembali ke jadwal</button>
    <section className="welcome"><div><p className="eyebrow">ADMINISTRASI</p><h1>Manajemen pengguna<span className="period">.</span></h1><p className="muted">Buat dan kelola akun tanpa memberi akses admin.</p></div><div className="welcome-mark"><ShieldCheck size={24}/></div></section>
    <section className="progress-panel"><div className="progress-heading"><div><span className="eyebrow">AKUN TERDAFTAR</span><h2>{users.filter(u=>u.role==='user').length} pengguna</h2></div><button className="secondary" onClick={()=>load().catch(e=>setError((e as Error).message))}><RefreshCw size={14}/> Muat ulang</button></div></section>
    <section className="planner">
      <div className="planner-head"><div><p className="eyebrow">AKUN BARU</p><h2>Tambah pengguna</h2></div><UserPlus size={22}/></div>
      <form className="editor admin-create-form" onSubmit={create}>
        <label>Nama tampilan<input value={displayName} onChange={e=>setDisplayName(e.target.value)} required maxLength={80}/></label>
        <label>Username<input value={username} onChange={e=>setUsername(e.target.value)} required minLength={3} maxLength={40} pattern="[A-Za-z0-9._-]+"/></label>
        <label>Password sementara<input type="password" value={password} onChange={e=>setPassword(e.target.value)} required minLength={12} autoComplete="new-password"/><span className="field-hint">Minimal 12 karakter. Pengguna wajib menggantinya saat login pertama.</span></label>
        <button className="primary" disabled={busy}><UserPlus size={15}/> Buat akun pengguna</button>
      </form>
      {notice&&<p className="success-note">{notice}</p>}{error&&<p className="error">{error}</p>}
      <div className="planner-head" style={{marginTop:34}}><div><p className="eyebrow">DAFTAR AKUN</p><h2>Pengguna terdaftar</h2></div></div>
      <div className="admin-user-list">{users.map(u=><article className="agenda-item admin-user" key={u.user_id}><div className="admin-user-icon">{u.role==='admin'?<ShieldCheck size={17}/>:<UserRound size={17}/>}</div><div className="agenda-main"><strong>{u.display_name}</strong><span>@{u.username} · {u.role==='admin'?'Admin utama':u.status==='active'?'Aktif':'Nonaktif'}</span></div>{u.role==='user'&&<div className="admin-actions"><button className="secondary" disabled={busy} onClick={()=>reset(u)}>Reset password</button><button className="secondary" disabled={busy} onClick={()=>toggle(u)}>{u.status==='active'?<UserX size={14}/>:<UserRound size={14}/>} {u.status==='active'?'Nonaktifkan':'Aktifkan'}</button></div>}</article>)}</div>
    </section>
  </main>;
}
