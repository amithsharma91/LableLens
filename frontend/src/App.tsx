import { BrowserRouter, Route, Routes } from 'react-router-dom';

import { ForgotPasswordPage } from './auth/ForgotPasswordPage';
import { ResetPasswordPage } from './auth/ResetPasswordPage';
import { AnalysisPage } from './ingredients/AnalysisPage';
import { OcrReviewPage } from './ingredients/OcrReviewPage';

function Home() {
  return (
    <main>
      <h1>LabelLens</h1>
      <p>
        <a href="/analyse">Analyse a label</a>
      </p>
      <p>
        <a href="/ocr">Review a label image</a>
      </p>
      <p>
        <a href="/auth/forgot-password">Forgot your password?</a>
      </p>
    </main>
  );
}

function NotFound() {
  return (
    <main>
      <h1>Page not found</h1>
    </main>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/analyse" element={<AnalysisPage />} />
        <Route path="/ocr" element={<OcrReviewPage />} />
        <Route path="/auth/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/auth/reset-password" element={<ResetPasswordPage />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </BrowserRouter>
  );
}