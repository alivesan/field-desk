import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.tsx';
import { ErrorBoundary, StartupFailure } from './components/ErrorBoundary.tsx';
import { CheckInPage } from './pages/CheckInPage.tsx';
import { CheckInScreenPage } from './pages/CheckInScreenPage.tsx';
import { PrintDeskPage } from './pages/PrintDeskPage.tsx';
import { PublicBracketPage } from './pages/PublicBracketPage.tsx';
import { ConfirmHost, ToastHost } from './components/ui.tsx';
import { loadState } from './lib/db.ts';
import './styles/base.css';
import './styles/motion.css';
import './styles/app.css';
import './styles/report.css';
import './styles/sync.css';
import './styles/flair.css';
import './styles/team.css';

const root = createRoot(document.getElementById('root')!);

// A player's QR check-in link is https://host/c/<token>. It's public: no sign-in, no sync engine,
// no local storage of anyone's data — just the check-in form. Never starts the staff app.
const checkInToken = location.pathname.match(/^\/c\/([A-Za-z0-9_-]{16,64})\/?$/)?.[1];

// The venue check-in screen is https://host/s/<check-in token>: for a TV at the venue — the QR and "14 of 21 here",
// then the live bracket once it's out. Public, no sign-in, no sync engine; it carries the same token the QR does.
const screenToken = location.pathname.match(/^\/s\/([A-Za-z0-9_-]{16,64})\/?$/)?.[1];

// The print desk's link is https://host/p/<token>: public too — this week's print files, no sign-in, no sync engine.
const printToken = location.pathname.match(/^\/p\/([A-Za-z0-9_-]{16,64})\/?$/)?.[1];

// A store's live bracket is https://host/b/<token>: public too — the bracket as it stands, no sign-in, no sync engine.
const bracketToken = location.pathname.match(/^\/b\/([A-Za-z0-9_-]{16,64})\/?$/)?.[1];

if (screenToken) {
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <CheckInScreenPage token={screenToken} />
      </ErrorBoundary>
    </StrictMode>,
  );
} else if (bracketToken) {
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <PublicBracketPage token={bracketToken} />
      </ErrorBoundary>
    </StrictMode>,
  );
} else if (printToken) {
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <PrintDeskPage token={printToken} />
        <ToastHost />
      </ErrorBoundary>
    </StrictMode>,
  );
} else if (checkInToken) {
  root.render(
    <StrictMode>
      <ErrorBoundary>
        <CheckInPage token={checkInToken} />
      </ErrorBoundary>
    </StrictMode>,
  );
} else {
  // A field admin's personal link, or a store team's, is https://host/K7Q2 — take the code, then tidy the URL.
  const code = location.pathname.match(/^\/([A-Za-z0-9]{6}|[A-Za-z0-9]{4})\/?$/)?.[1]; // 6 characters; links from before are 4
  if (code) history.replaceState(null, '', '/' + location.hash);

  loadState(code).then(
    () =>
      root.render(
        <StrictMode>
          <ErrorBoundary>
            <App />
            <ConfirmHost />
            <ToastHost />
          </ErrorBoundary>
        </StrictMode>,
      ),
    (error) => root.render(<StartupFailure error={error} />),
  );
}
