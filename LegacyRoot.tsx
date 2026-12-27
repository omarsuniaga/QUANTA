import React from 'react';
import App from './App';
import { ToastProvider, AuthProvider, SettingsProvider, TransactionsProvider, I18nProvider } from './contexts';
export default function LegacyRoot(){return <I18nProvider><ToastProvider><AuthProvider><SettingsProvider><TransactionsProvider><App /></TransactionsProvider></SettingsProvider></AuthProvider></ToastProvider></I18nProvider>;}
