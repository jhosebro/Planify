import React, { useEffect } from 'react';
import { ActivityIndicator, Appearance, Platform, StyleSheet, Text, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppNavigator } from '@/navigation/AppNavigator';
import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';
import { useThemeStore } from '@/store/themeStore';
import { BudgetService } from '@/services/budgets';
import { TrackingService } from '@/services/tracking';
import { installWebAlert } from '@/lib/webAlert';

installWebAlert();

/**
 * Error boundary to catch rendering errors.
 */
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { hasError: boolean; error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorContainer}>
          <Text style={styles.errorTitle}>Algo salió mal</Text>
          <Text style={styles.errorMessage}>
            {this.state.error?.message ?? 'Error desconocido'}
          </Text>
        </View>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const { mode, resolvedTheme, setSystemTheme, loadPersistedTheme } = useThemeStore();

  const runStartupTasks = async () => {
    const userId = useAuthStore.getState().userId;
    if (!userId) return;
    try {
      await new BudgetService().ensureMonthlyReset();
    } catch {
      // La falta de red no debe bloquear el arranque; se reintenta el próximo inicio
    }
    try {
      await new TrackingService().refreshPending();
    } catch (err) {
      console.error('[App] tracking refresh error:', err);
    }
  };

  // Web: barras de scroll finas y del color del tema en lugar de las grises del navegador
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const id = 'planify-scrollbars';
    const el = document.getElementById(id) ?? document.head.appendChild(Object.assign(document.createElement('style'), { id }));
    const thumb = resolvedTheme === 'dark' ? '#3A424F' : '#B4BECC';
    el.textContent = `
      * { scrollbar-width: thin; scrollbar-color: ${thumb} transparent; }
      @supports not (scrollbar-color: auto) {
        ::-webkit-scrollbar { width: 8px; height: 8px; }
        ::-webkit-scrollbar-track { background: transparent; }
        ::-webkit-scrollbar-thumb { background: ${thumb}; border-radius: 4px; }
      }`;
  }, [resolvedTheme]);

  useEffect(() => {
    // Load persisted theme preference
    loadPersistedTheme();

    // Set initial system theme
    const colorScheme = Appearance.getColorScheme();
    setSystemTheme(colorScheme === 'dark');

    // Listen for system appearance changes
    const subscription = Appearance.addChangeListener(({ colorScheme }) => {
      setSystemTheme(colorScheme === 'dark');
    });

    return () => subscription.remove();
  }, []);

  useEffect(() => {
    // Listen for auth state changes from Supabase
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        const store = useAuthStore.getState();
        if (session) {
          store.setAuth(
            session.access_token,
            session.refresh_token,
            session.user.id
          );
          runStartupTasks();
        } else {
          store.clearAuth();
        }
      }
    );

    // On web, handle OAuth redirect code exchange
    if (Platform.OS === 'web') {
      const url = new URL(window.location.href);
      const code = url.searchParams.get('code');

      if (code) {
        supabase.auth.exchangeCodeForSession(code).then(({ data, error }) => {
          if (!error && data.session) {
            window.history.replaceState({}, '', url.pathname);
          }
        });
      }
    }

    // Check for existing session on app load
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (session) {
        const store = useAuthStore.getState();
        store.setAuth(
          session.access_token,
          session.refresh_token,
          session.user.id
        );
        runStartupTasks();
      }
    });

    // Hydrate onboarding flag from AsyncStorage
    useAuthStore.getState().hydrateOnboarding();

    return () => subscription.unsubscribe();
  }, []);

  return (
    <ErrorBoundary>
      <SafeAreaProvider>
        <AppNavigator />
        <StatusBar style={resolvedTheme === 'dark' ? 'light' : 'dark'} />
      </SafeAreaProvider>
    </ErrorBoundary>
  );
}

const styles = StyleSheet.create({
  errorContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#F5F6FA',
    padding: 24,
  },
  errorTitle: {
    fontSize: 20,
    fontWeight: '700',
    color: '#E74C3C',
    marginBottom: 8,
  },
  errorMessage: {
    fontSize: 14,
    color: '#666',
    textAlign: 'center',
  },
});
