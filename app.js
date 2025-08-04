/*
  Main application logic for the Music Organizer PWA.

  The app uses Firebase to handle authentication and data storage.  When a user
  signs in, the UI updates to display navigation tabs and data entry forms for
  the different collections (répertoire, agenda, matériel et liens utiles).

  Data is stored in Cloud Firestore under a user‑specific namespace:
  users/{uid}/repertoire, users/{uid}/agenda, etc.  Firestore’s offline
  capabilities automatically cache data on the client so the application
  continues to work without network connectivity【862668305963610†L1312-L1336】.  A
  service worker is also registered to cache static assets for offline support
  as recommended for PWAs【417797414342385†L137-L150】.

  IMPORTANT: Replace the properties of `firebaseConfig` with your own Firebase
  project’s configuration.  You can find this information in the Firebase
  console under Project settings → General.
*/

// Import only the Firebase modules we need.  Using modular imports keeps the
// bundle size smaller and improves initial load time【353306397397877†L579-L603】.
import {
  initializeApp
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore,
  enableIndexedDbPersistence,
  collection,
  addDoc,
  deleteDoc,
  doc,
  serverTimestamp,
  query,
  orderBy,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

// Import analytics to log basic usage statistics.  Analytics are optional and
// require a measurementId in your Firebase configuration.
import { getAnalytics } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-analytics.js';

// Firebase project configuration. These values have been provided by the user
// for the dacapo-app-vf project. See the Firebase console for details.
const firebaseConfig = {
  apiKey: 'AIzaSyArbsKOAKlHqaTfnmfaiJmf21bYyqtIzUA',
  authDomain: 'dacapo-app-vf.firebaseapp.com',
  projectId: 'dacapo-app-vf',
  storageBucket: 'dacapo-app-vf.firebasestorage.app',
  messagingSenderId: '1049755394266',
  appId: '1:1049755394266:web:6ba9b821dbaee37f7105e3',
  measurementId: 'G-ZF2EDGZGTS'
};

// Initialize Firebase and Firestore
const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

// Initialize analytics.  If measurementId is not set, this call is a no-op.
try {
  getAnalytics(app);
} catch (err) {
  // Analytics may fail when running on file:// protocol or unsupported
  console.warn('Analytics not initialized:', err);
}

// Enable offline persistence for Firestore so data is cached on the device
// and synchronized when connectivity is restored【862668305963610†L1312-L1336】.
enableIndexedDbPersistence(db).catch((err) => {
  console.warn('IndexedDB persistence could not be enabled:', err.code);
});

// DOM references
const authSection = document.getElementById('auth-section');
const navbar = document.getElementById('navbar');
const tabs = document.querySelectorAll('nav button.tab');
const sections = document.querySelectorAll('.content-section');

// Form and list references for each collection.  We use `let` for the forms
// because they may be replaced when the auth state changes to avoid
// duplicate event listeners.
let repertoireForm = document.getElementById('repertoire-form');
const repertoireList = document.getElementById('repertoire-list');

let agendaForm = document.getElementById('agenda-form');
const agendaList = document.getElementById('agenda-list');

let materielForm = document.getElementById('materiel-form');
const materielList = document.getElementById('materiel-list');

let linksForm = document.getElementById('links-form');
const linksList = document.getElementById('links-list');

const donateButton = document.getElementById('donate-button');

// Keep track of Firestore listeners to unsubscribe when user signs out
let unsubscribeFunctions = [];

/**
 * Render the login/sign‑up form into the auth section.  Users can either
 * authenticate with an existing email/password or create a new account.
 */
function renderLoginForm() {
  navbar.classList.add('hidden');
  // Hide all content sections
  sections.forEach(sec => sec.classList.add('hidden'));
  authSection.innerHTML = `
    <form id="login-form" class="auth-form">
      <label>
        Adresse e‑mail :
        <input type="email" id="login-email" required />
      </label>
      <label>
        Mot de passe :
        <input type="password" id="login-password" required />
      </label>
      <div class="auth-buttons">
        <button type="submit">Se connecter</button>
        <button type="button" id="signup-btn">Créer un compte</button>
      </div>
      <p id="auth-error" class="error-message"></p>
    </form>
  `;
  const loginForm = document.getElementById('login-form');
  const signupBtn = document.getElementById('signup-btn');
  const errorMsg = document.getElementById('auth-error');
  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    errorMsg.textContent = '';
    try {
      await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
      errorMsg.textContent = err.message;
    }
  });
  signupBtn.addEventListener('click', async () => {
    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;
    errorMsg.textContent = '';
    try {
      await createUserWithEmailAndPassword(auth, email, password);
    } catch (err) {
      errorMsg.textContent = err.message;
    }
  });
}

/**
 * Render the signed‑in state.  Shows the user’s email and a logout button.
 * Also reveals the navigation bar so the user can access the app’s features.
 * @param {import('firebase/auth').User} user
 */
function renderUserInfo(user) {
  authSection.innerHTML = `
    <span>Connecté en tant que <strong>${user.email}</strong></span>
    <button id="logout-btn">Se déconnecter</button>
  `;
  document.getElementById('logout-btn').addEventListener('click', () => {
    signOut(auth);
  });
  navbar.classList.remove('hidden');
}

/**
 * Helper to clear all Firestore listeners when the user signs out.
 */
function removeListeners() {
  unsubscribeFunctions.forEach(unsub => unsub());
  unsubscribeFunctions = [];
}

/**
 * Subscribe to Firestore collections for the given user and update the UI in
 * real time.  Each call to onSnapshot returns an unsubscribe function which
 * is stored for later cleanup.
 * @param {import('firebase/auth').User} user
 */
function setupDataListeners(user) {
  const basePath = ['users', user.uid];
  // Répertoire listener
  {
    const collRef = collection(db, ...basePath, 'repertoire');
    const q = query(collRef, orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(q, snapshot => {
      // Clear current list
      repertoireList.innerHTML = '';
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const li = document.createElement('li');
        const content = document.createElement('div');
        content.className = 'item-content';
        content.innerHTML = `
          <strong>${data.title}</strong> – ${data.composer}<br />
          <em>${data.progress || ''}</em><br />
          <span>${data.notes || ''}</span>
        `;
        const delBtn = document.createElement('button');
        delBtn.className = 'delete-btn';
        delBtn.textContent = 'Supprimer';
        delBtn.addEventListener('click', () => {
          deleteDoc(doc(db, ...basePath, 'repertoire', docSnap.id));
        });
        li.appendChild(content);
        li.appendChild(delBtn);
        repertoireList.appendChild(li);
      });
    });
    unsubscribeFunctions.push(unsub);
  }
  // Agenda listener
  {
    const collRef = collection(db, ...basePath, 'agenda');
    const q = query(collRef, orderBy('datetime', 'asc'));
    const unsub = onSnapshot(q, snapshot => {
      agendaList.innerHTML = '';
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const li = document.createElement('li');
        const content = document.createElement('div');
        content.className = 'item-content';
        const paid = data.paid ? '✅ payé' : '❌ pas payé';
        // Convert Firestore Timestamp to a JavaScript Date.  Firestore stores
        // timestamps as objects with a `toDate()` method; if the field is a
        // plain Date (when added via new Date()), we use it directly.
        let dateObj = null;
        if (data.datetime) {
          if (typeof data.datetime.toDate === 'function') {
            dateObj = data.datetime.toDate();
          } else if (data.datetime instanceof Date) {
            dateObj = data.datetime;
          } else if (data.datetime.seconds) {
            // Timestamp object contains seconds property
            dateObj = new Date(data.datetime.seconds * 1000);
          }
        }
        const dateStr = dateObj ? dateObj.toLocaleString() : '';
        content.innerHTML = `
          <strong>${data.title}</strong> – ${dateStr}<br />
          <span>${data.location || ''}</span><br />
          <em>${paid}</em><br />
          <span>${data.notes || ''}</span><br />
          ${data.contractUrl ? `<a href="${data.contractUrl}" target="_blank">Contrat</a>` : ''}
        `;
        const delBtn = document.createElement('button');
        delBtn.className = 'delete-btn';
        delBtn.textContent = 'Supprimer';
        delBtn.addEventListener('click', () => {
          deleteDoc(doc(db, ...basePath, 'agenda', docSnap.id));
        });
        li.appendChild(content);
        li.appendChild(delBtn);
        agendaList.appendChild(li);
      });
    });
    unsubscribeFunctions.push(unsub);
  }
  // Matériel listener
  {
    const collRef = collection(db, ...basePath, 'materiel');
    const q = query(collRef, orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(q, snapshot => {
      materielList.innerHTML = '';
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const li = document.createElement('li');
        const content = document.createElement('div');
        content.className = 'item-content';
        // Compute next replacement date if duration is provided
        let replacement = '';
        if (data.purchaseDate && data.durationMonths) {
          let purchase;
          if (typeof data.purchaseDate.toDate === 'function') {
            purchase = data.purchaseDate.toDate();
          } else if (data.purchaseDate instanceof Date) {
            purchase = data.purchaseDate;
          } else if (data.purchaseDate.seconds) {
            purchase = new Date(data.purchaseDate.seconds * 1000);
          }
          if (purchase) {
            const next = new Date(purchase.getTime());
            next.setMonth(next.getMonth() + data.durationMonths);
            replacement = `Remplacer vers ${next.toLocaleDateString()}`;
          }
        }
        const toBuy = data.toBuy ? 'À acheter' : '';
        content.innerHTML = `
          <strong>${data.type}</strong> ${toBuy}<br />
          <span>${replacement}</span><br />
          <span>${data.notes || ''}</span>
        `;
        const delBtn = document.createElement('button');
        delBtn.className = 'delete-btn';
        delBtn.textContent = 'Supprimer';
        delBtn.addEventListener('click', () => {
          deleteDoc(doc(db, ...basePath, 'materiel', docSnap.id));
        });
        li.appendChild(content);
        li.appendChild(delBtn);
        materielList.appendChild(li);
      });
    });
    unsubscribeFunctions.push(unsub);
  }
  // Links listener
  {
    const collRef = collection(db, ...basePath, 'links');
    const q = query(collRef, orderBy('createdAt', 'desc'));
    const unsub = onSnapshot(q, snapshot => {
      linksList.innerHTML = '';
      snapshot.forEach(docSnap => {
        const data = docSnap.data();
        const li = document.createElement('li');
        const content = document.createElement('div');
        content.className = 'item-content';
        content.innerHTML = `
          <strong>${data.category}</strong><br />
          <a href="${data.url}" target="_blank">${data.url}</a><br />
          <span>${data.description || ''}</span>
        `;
        const delBtn = document.createElement('button');
        delBtn.className = 'delete-btn';
        delBtn.textContent = 'Supprimer';
        delBtn.addEventListener('click', () => {
          deleteDoc(doc(db, ...basePath, 'links', docSnap.id));
        });
        li.appendChild(content);
        li.appendChild(delBtn);
        linksList.appendChild(li);
      });
    });
    unsubscribeFunctions.push(unsub);
  }
}

/**
 * Attach submit handlers to each form to create new documents in Firestore.
 * Requires that the user be authenticated.
 */
function attachFormHandlers(user) {
  const basePath = ['users', user.uid];
  repertoireForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      title: document.getElementById('rep-title').value.trim(),
      composer: document.getElementById('rep-composer').value.trim(),
      progress: document.getElementById('rep-progress').value.trim(),
      notes: document.getElementById('rep-notes').value.trim(),
      createdAt: serverTimestamp()
    };
    await addDoc(collection(db, ...basePath, 'repertoire'), data);
    // Reset form
    repertoireForm.reset();
  });
  agendaForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const datetimeValue = document.getElementById('ag-datetime').value;
    const data = {
      title: document.getElementById('ag-title').value.trim(),
      location: document.getElementById('ag-location').value.trim(),
      datetime: datetimeValue ? new Date(datetimeValue) : null,
      contractUrl: document.getElementById('ag-contract').value.trim(),
      paid: document.getElementById('ag-paid').checked,
      notes: document.getElementById('ag-notes').value.trim(),
      createdAt: serverTimestamp()
    };
    await addDoc(collection(db, ...basePath, 'agenda'), data);
    agendaForm.reset();
  });
  materielForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const purchaseDateVal = document.getElementById('mat-purchase').value;
    const duration = parseInt(document.getElementById('mat-duration').value, 10);
    const data = {
      type: document.getElementById('mat-type').value.trim(),
      purchaseDate: purchaseDateVal ? new Date(purchaseDateVal) : null,
      durationMonths: isNaN(duration) ? null : duration,
      toBuy: document.getElementById('mat-to-buy').checked,
      notes: document.getElementById('mat-notes').value.trim(),
      createdAt: serverTimestamp()
    };
    await addDoc(collection(db, ...basePath, 'materiel'), data);
    materielForm.reset();
  });
  linksForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const data = {
      category: document.getElementById('link-category').value.trim(),
      url: document.getElementById('link-url').value.trim(),
      description: document.getElementById('link-description').value.trim(),
      createdAt: serverTimestamp()
    };
    await addDoc(collection(db, ...basePath, 'links'), data);
    linksForm.reset();
  });
}

/**
 * Update tab visibility when a navigation button is clicked.
 */
function setupTabs() {
  tabs.forEach(btn => {
    btn.addEventListener('click', () => {
      tabs.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      const target = btn.getAttribute('data-target');
      sections.forEach(sec => {
        if (sec.id === target) {
          sec.classList.remove('hidden');
          sec.classList.add('visible');
        } else {
          sec.classList.add('hidden');
          sec.classList.remove('visible');
        }
      });
    });
  });
}

// Initialize tabs
setupTabs();

// Handle auth state changes
onAuthStateChanged(auth, (user) => {
  // Clean up any existing listeners to avoid multiple subscriptions
  removeListeners();
  // Remove previous form handlers to avoid duplicate submissions
  repertoireForm.replaceWith(repertoireForm.cloneNode(true));
  agendaForm.replaceWith(agendaForm.cloneNode(true));
  materielForm.replaceWith(materielForm.cloneNode(true));
  linksForm.replaceWith(linksForm.cloneNode(true));
  // Reassign new references to the cloned forms
  const newRepForm = document.getElementById('repertoire-form');
  const newAgForm = document.getElementById('agenda-form');
  const newMatForm = document.getElementById('materiel-form');
  const newLinksForm = document.getElementById('links-form');
  // Since we replaced the forms, update the global variables
  // (Shadowing variables ensures the next handlers attach to the correct elements)
  repertoireForm = newRepForm;
  agendaForm = newAgForm;
  materielForm = newMatForm;
  linksForm = newLinksForm;
  if (user) {
    renderUserInfo(user);
    // Show first tab by default
    tabs[0].click();
    setupDataListeners(user);
    attachFormHandlers(user);
    // Set donation link (example PayPal donation URL)
    donateButton.href = 'https://www.paypal.com/donate';
  } else {
    renderLoginForm();
    donateButton.href = '#';
  }
});

// Register service worker for offline support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker
      .register('/service-worker.js')
      .catch((err) => console.error('Service worker registration failed:', err));
  });
}