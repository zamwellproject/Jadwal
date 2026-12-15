import { initializeApp } from 'firebase/app';
import { getMessaging, getToken, isSupported, type Messaging } from 'firebase/messaging';

const firebaseConfig = {
  apiKey: "AIzaSyBmcwkUOX35GiRDkqY7JnaRUUVcZFL09hs",
  authDomain: "jadwal-zamwell.firebaseapp.com",
  projectId: "jadwal-zamwell",
  storageBucket: "jadwal-zamwell.firebasestorage.app",
  messagingSenderId: "512417670804",
  appId: "1:512417670804:web:aefbba2c2e92dd58c4f681"
};
const VAPID_PUBLIC_KEY = "BF-96nRCiSZ_2NYcutWArd0052Etz2ARVsNSEXk4pkQziSsq56Hceh76t1nZLYk1ZLi7ho0q32ziXKl9Wi67JAY";
const firebaseApp = initializeApp(firebaseConfig);

export async function getJadwalPushToken(serviceWorkerRegistration: ServiceWorkerRegistration): Promise<string> {
  if (!(await isSupported())) {
    throw new Error('Firebase Cloud Messaging tidak didukung pada browser ini. Di iPad, buka aplikasi dari Layar Utama.');
  }
  const messaging: Messaging = getMessaging(firebaseApp);
  const token = await getToken(messaging, {
    vapidKey: VAPID_PUBLIC_KEY,
    serviceWorkerRegistration
  });
  if (!token) throw new Error('Token not available. Periksa izin notifikasi dan Web Push certificates.');
  return token;
}
