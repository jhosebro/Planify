import React, { useCallback, useContext, useMemo, useRef, useState } from 'react';
import { colors } from '@/theme';
import { useThemeColors, useIsDarkTheme } from '@/hooks/useThemeColors';
import { neuSurface, neuShadow, neuProgress } from '@/lib/neumorphic';
import { ScreenTourModal, type TourSlide } from '@/components/ScreenTourModal';
import { useScreenTour } from '@/hooks/useScreenTour';
import {
  Dimensions,
  FlatList,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LineChart } from 'react-native-chart-kit';
import { useFocusEffect, useNavigation, type CompositeNavigationProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { BottomTabNavigationProp } from '@react-navigation/bottom-tabs';
import type { MainStackParamList, TabParamList } from '@/navigation/types';
import { DesktopTabContext } from '@/navigation/DesktopTabContext';
import { TrackingService, type TrackingItem } from '@/services/tracking';
import { ReminderService } from '@/services/reminders';
import { useResponsiveLayout, type ResponsiveLayout } from '@/hooks/useResponsiveLayout';
import { SimpleLineChart } from '@/components/SimpleLineChart';
import { ModernDonutChart } from '@/components/ModernDonutChart';
import { ScreenSkeleton } from '@/components/Skeleton';
import { DashboardService } from '@/services/dashboard';
import type { DashboardData, CategoryDistribution, MonthlyTrend } from '@/types/dashboard';
import type { BudgetConsumption, Reminder, Transaction } from '@/types';
import { formatMoney } from '@/utils/money';

// ─── Constants ───────────────────────────────────────────────────────────────

const CHART_WIDTH = Math.max(Dimensions.get('window').width - 32, 280);

type DateRangeOption = 'this_month' | 'last_3_months' | 'last_6_months' | 'custom';

interface DateRange {
  from: Date;
  to: Date;
}

const CATEGORY_COLORS = [
  '#FF6384',
  '#36A2EB',
  '#FFCE56',
  '#4BC0C0',
  '#9966FF',
  '#FF9F40',
  '#E7E9ED',
  '#7BC67E',
  '#F7464A',
  '#46BFBD',
];

// ─── Helpers ─────────────────────────────────────────────────────────────────


function getDateRange(option: DateRangeOption): DateRange {
  const now = new Date();
  const to = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

  switch (option) {
    case 'this_month': {
      const from = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from, to };
    }
    case 'last_3_months': {
      const from = new Date(now.getFullYear(), now.getMonth() - 2, 1);
      return { from, to };
    }
    case 'last_6_months': {
      const from = new Date(now.getFullYear(), now.getMonth() - 5, 1);
      return { from, to };
    }
    case 'custom':
    default: {
      const from = new Date(now.getFullYear(), now.getMonth(), 1);
      return { from, to };
    }
  }
}

function formatMonth(monthStr: string): string {
  if (!monthStr || !monthStr.includes('-')) return monthStr ?? '';
  const [, month] = monthStr.split('-');
  const months = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const idx = parseInt(month, 10) - 1;
  return months[idx] ?? month;
}

function formatDate(date: Date): string {
  const day = date.getDate().toString().padStart(2, '0');
  const month = (date.getMonth() + 1).toString().padStart(2, '0');
  return `${day}/${month}`;
}

// ─── Component ───────────────────────────────────────────────────────────────

export function DashboardScreen() {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';
  const dashboardService = useMemo(() => new DashboardService(), []);
  const trackingService = useMemo(() => new TrackingService(), []);
  const reminderService = useMemo(() => new ReminderService(), []);
  const [pendingItems, setPendingItems] = useState<PendingItem[]>([]);
  const [pendingReminders, setPendingReminders] = useState<Reminder[]>([]);
  const layout = useResponsiveLayout();
  const isDesktop = Platform.OS === 'web' && layout.isDesktop;

  const { visible: tourVisible, openTour, closeTour } = useScreenTour('dashboard');

  const TOUR_SLIDES: TourSlide[] = [
    {
      icon: 'chart-bar',
      title: 'Tu resumen financiero',
      description: 'El Dashboard muestra un resumen completo de tu situación financiera: saldo total, gastos por categoría y tendencias mensuales.',
    },
    {
      icon: 'target',
      title: 'Filtros de tiempo',
      description: 'Usa los botones "Este mes", "3 meses" y "6 meses" para ver cómo evolucionaron tus finanzas en diferentes períodos.',
    },
    {
      icon: 'chart-pie',
      title: 'Distribución de gastos',
      description: 'El gráfico de dona muestra en qué categorías gastas más. Toca cada categoría de la leyenda para resaltarla.',
    },
    {
      icon: 'trending-up',
      title: 'Tendencias y presupuestos',
      description: 'Debajo de los gráficos verás el estado de tus presupuestos activos y tus últimos movimientos registrados.',
    },
  ];

  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [selectedRange, setSelectedRange] = useState<DateRangeOption>('this_month');
  const hasLoaded = useRef(false);
  const loadedRange = useRef<DateRangeOption | null>(null);

  const loadDashboardData = useCallback(async () => {
    const rangeChanged = loadedRange.current !== null && loadedRange.current !== selectedRange;
    if (!hasLoaded.current || rangeChanged) setLoading(true);
    try {
      const dateRange = getDateRange(selectedRange);
      const dashboardData = await dashboardService.getDashboardData(dateRange);
      setData(dashboardData);
      // Pending items must never block the dashboard
      trackingService.getPendingItems().then(setPendingItems).catch((e) => console.error('Error loading pending items:', e));
      reminderService.getAll()
        .then((all) => setPendingReminders(all.filter(isReminderDue)))
        .catch((e) => console.error('Error loading pending reminders:', e));
      loadedRange.current = selectedRange;
      hasLoaded.current = true;
    } catch (error) {
      console.error('Error loading dashboard data:', error);
    } finally {
      setLoading(false);
    }
  }, [dashboardService, trackingService, reminderService, selectedRange]);

  useFocusEffect(
    useCallback(() => {
      loadDashboardData();
    }, [loadDashboardData])
  );

  if (loading) {
    return <ScreenSkeleton variant="dashboard" />;
  }

  if (!data) {
    return (
      <View style={[styles.emptyContainer, { backgroundColor: colors.backgroundPrimary }]}>
        <Text style={[styles.emptyText, { color: colors.textSecondary }]}>No se pudieron cargar los datos del dashboard.</Text>
        <TouchableOpacity style={[styles.retryButton, { backgroundColor: colors.primary }, neuShadow(scheme, 'raised')]} onPress={loadDashboardData}>
          <Text style={[styles.retryButtonText, { color: colors.textInverse }]}>Reintentar</Text>
        </TouchableOpacity>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView style={[styles.container, { backgroundColor: colors.backgroundPrimary }]} contentContainerStyle={[
        styles.contentContainer,
        isDesktop && { paddingHorizontal: layout.contentPadding, maxWidth: layout.contentMaxWidth, alignSelf: 'center', width: '100%' },
      ]}>
        {/* Date Range Selector */}
        <DateRangeSelector selected={selectedRange} onSelect={setSelectedRange} />

        {/* Total Balance */}
        <TotalBalanceCard balance={data.totalBalance} />

        {/* Unpaid budget reminders and pending purchases from tracking lists */}
        <PendingRemindersSection reminders={pendingReminders} />
        <PendingPurchasesSection items={pendingItems} />

        {/* Desktop: Two-column grid for charts */}
        {isDesktop ? (
          <View style={desktopStyles.gridRow}>
            <View style={desktopStyles.gridCol}>
              <CategoryDistributionChart distribution={data.categoryDistribution} layout={layout} />
            </View>
            <View style={desktopStyles.gridCol}>
              <MonthlyTrendsChart trends={data.monthlyTrends} layout={layout} />
            </View>
          </View>
        ) : (
          <>
            <CategoryDistributionChart distribution={data.categoryDistribution} layout={layout} />
            <MonthlyTrendsChart trends={data.monthlyTrends} layout={layout} />
          </>
        )}

        {/* Desktop: Two-column grid for budgets and transactions */}
        {isDesktop ? (
          <View style={desktopStyles.gridRow}>
            <View style={desktopStyles.gridCol}>
              <BudgetProgressSection budgets={data.activeBudgets} />
            </View>
            <View style={desktopStyles.gridCol}>
              <RecentTransactionsSection transactions={data.recentTransactions} />
            </View>
          </View>
        ) : (
          <>
            <BudgetProgressSection budgets={data.activeBudgets} />
            <RecentTransactionsSection transactions={data.recentTransactions} />
          </>
        )}
      </ScrollView>

      <ScreenTourModal visible={tourVisible} slides={TOUR_SLIDES} onClose={closeTour} />
    </View>
  );
}

// ─── Date Range Selector ─────────────────────────────────────────────────────

interface DateRangeSelectorProps {
  selected: DateRangeOption;
  onSelect: (option: DateRangeOption) => void;
}

const DATE_RANGE_OPTIONS: { key: DateRangeOption; label: string }[] = [
  { key: 'this_month', label: 'Este mes' },
  { key: 'last_3_months', label: '3 meses' },
  { key: 'last_6_months', label: '6 meses' },
];

function DateRangeSelector({ selected, onSelect }: DateRangeSelectorProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';

  return (
    <View style={styles.dateRangeContainer}>
      {DATE_RANGE_OPTIONS.map((option) => (
        <TouchableOpacity
          key={option.key}
          style={[
            styles.dateRangeButton,
            selected === option.key
              ? { backgroundColor: colors.primary, ...neuShadow(scheme, 'pressed') }
              : neuSurface(scheme, 'flat'),
          ]}
          onPress={() => onSelect(option.key)}
          accessibilityRole="button"
          accessibilityState={{ selected: selected === option.key }}
          accessibilityLabel={`Filtrar por ${option.label}`}
        >
          <Text
            style={[
              styles.dateRangeButtonText,
              { color: colors.textSecondary },
              selected === option.key && [styles.dateRangeButtonTextActive, { color: colors.textInverse }],
            ]}
          >
            {option.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ─── Total Balance Card ──────────────────────────────────────────────────────

interface TotalBalanceCardProps {
  balance: number;
}

function TotalBalanceCard({ balance }: TotalBalanceCardProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';

  return (
    <View style={[styles.balanceCard, { backgroundColor: colors.primary }, neuShadow(scheme, 'raised')]}>
      <Text style={styles.balanceLabel}>Saldo Total</Text>
      <Text style={[styles.balanceAmount, { color: '#FFFFFF' }, balance < 0 && styles.negativeAmount]}>
        {formatMoney(balance)}
      </Text>
    </View>
  );
}

// ─── Pending Sections ────────────────────────────────────────────────────────

const PENDING_LIMIT = 5;

type PendingItem = TrackingItem & { listName: string };
/** En escritorio las pestañas no son un navigator; en móvil sí. */
function useGoToTab() {
  const navigation = useNavigation<DashboardNav>();
  const desktopNavigate = useContext(DesktopTabContext);
  return (route: keyof TabParamList) => (desktopNavigate ? desktopNavigate(route) : navigation.navigate(route as any));
}

type DashboardNav = CompositeNavigationProp<
  BottomTabNavigationProp<TabParamList>,
  NativeStackNavigationProp<MainStackParamList>
>;

/** Same rule as the Budgets screen: unpaid and overdue or due this month. */
function isReminderDue(r: Reminder): boolean {
  if (r.isPaid) return false;
  const now = new Date();
  const due = new Date(r.dueDate);
  return r.isOverdue || (due.getFullYear() === now.getFullYear() && due.getMonth() === now.getMonth());
}

interface PendingRow {
  key: string;
  title: string;
  subtitle: string;
  amount: number;
  danger?: boolean;
  onPress: () => void;
}

function PendingCard({ title, rows, onSeeAll }: { title: string; rows: PendingRow[]; onSeeAll: () => void }) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';

  if (rows.length === 0) return null;

  const total = rows.reduce((sum, r) => sum + r.amount, 0);

  return (
    <View style={[neuSurface(scheme, 'raised'), styles.sectionCard]}>
      <View style={styles.budgetHeader}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>{title} ({rows.length})</Text>
        <Text style={[styles.budgetAmount, { color: colors.textSecondary }]}>{formatMoney(total)}</Text>
      </View>
      {rows.slice(0, PENDING_LIMIT).map((row) => (
        <TouchableOpacity
          key={row.key}
          style={[styles.transactionRow, { borderBottomColor: colors.borderInset }]}
          onPress={row.onPress}
          accessibilityRole="button"
          accessibilityLabel={`${row.title}, ${row.subtitle}`}
        >
          <View style={styles.transactionInfo}>
            <Text style={[styles.transactionDescription, { color: colors.textPrimary }]}>{row.title}</Text>
            <Text style={[styles.transactionDate, { color: row.danger ? colors.redExpenses : colors.textTertiary }]}>
              {row.subtitle}
            </Text>
          </View>
          <Text style={[styles.transactionAmount, { color: colors.textPrimary }]}>{formatMoney(row.amount)}</Text>
        </TouchableOpacity>
      ))}
      <TouchableOpacity style={styles.seeAllButton} onPress={onSeeAll} accessibilityRole="button">
        <Text style={[styles.seeAllText, { color: colors.primary }]}>Ver todos</Text>
      </TouchableOpacity>
    </View>
  );
}

function PendingRemindersSection({ reminders }: { reminders: Reminder[] }) {
  const goToTab = useGoToTab();
  const goToBudgets = () => goToTab('Budgets');
  return (
    <PendingCard
      title="Pagos pendientes"
      onSeeAll={goToBudgets}
      rows={reminders.map((r) => ({
        key: r.id,
        title: r.description,
        subtitle: `${r.isOverdue ? 'Vencido' : 'Vence'} ${formatDate(new Date(r.dueDate))}`,
        amount: r.amount,
        danger: r.isOverdue,
        onPress: goToBudgets,
      }))}
    />
  );
}

function PendingPurchasesSection({ items }: { items: PendingItem[] }) {
  const navigation = useNavigation<DashboardNav>();
  const goToTab = useGoToTab();
  return (
    <PendingCard
      title="Pendientes por comprar"
      onSeeAll={() => goToTab('Tracking')}
      rows={items.map((item) => ({
        key: item.id,
        title: item.name,
        subtitle: item.listName + (item.nextPurchaseDate ? ` · se acaba ${formatDate(item.nextPurchaseDate)}` : ''),
        amount: item.price,
        onPress: () => navigation.navigate('TrackingListDetail', { listId: item.listId }),
      }))}
    />
  );
}

// ─── Category Distribution Chart ─────────────────────────────────────────────

interface CategoryDistributionChartProps {
  distribution: CategoryDistribution[];
  layout: ResponsiveLayout;
}

function CategoryDistributionChart({ distribution, layout }: CategoryDistributionChartProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';
  const [activeCat, setActiveCat] = useState<string | null>(null);

  if (distribution.length === 0) {
    return (
      <View style={[neuSurface(scheme, 'raised'), styles.chartCard]}>
        <Text style={[styles.chartTitle, { color: colors.textPrimary }]}>Distribución por Categoría</Text>
        <Text style={[styles.emptyChartText, { color: colors.textTertiary }]}>No hay gastos registrados en este período.</Text>
      </View>
    );
  }

  const slices = distribution.map((item, index) => ({
    label: item.categoryName,
    value: item.amount / 100,
    color: CATEGORY_COLORS[index % CATEGORY_COLORS.length],
  }));

  const highlighted = activeCat ? (distribution.find((d) => d.categoryName === activeCat) ?? null) : null;

  return (
    <View style={[neuSurface(scheme, 'raised'), styles.chartCard, { overflow: 'hidden' }]}>
      <Text style={[styles.chartTitle, { color: colors.textPrimary }]}>Distribución por Categoría</Text>
      {slices.length > 0 ? (
        <View style={styles.donutWrap}>
          <ModernDonutChart slices={slices} size={190} thickness={26} />
        </View>
      ) : (
        <Text style={[styles.emptyChartText, { color: colors.textTertiary }]}>Sin datos para mostrar.</Text>
      )}

      {/* Interactive legend */}
      <View style={styles.donutLegend}>
        {distribution.map((item, index) => (
          <TouchableOpacity
            key={item.categoryId}
            style={styles.donutLegendRow}
            onPress={() => setActiveCat(activeCat === item.categoryName ? null : item.categoryName)}
            accessibilityRole="button"
          >
            <View style={[styles.donutLegendDot, { backgroundColor: CATEGORY_COLORS[index % CATEGORY_COLORS.length] }]} />
            <Text style={[styles.donutLegendLabel, { color: colors.textSecondary }]}>{item.categoryName}</Text>
            <Text style={[styles.donutLegendValue, { color: colors.textPrimary }]}>
              {formatMoney(item.amount)} · {item.percentage.toFixed(1)}%
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {highlighted && (
        <View style={[styles.donutHighlight, { backgroundColor: colors.primary + '12' }]}>
          <Text style={[styles.donutHighlightText, { color: colors.primary }]}>
            {highlighted.categoryName}: {formatMoney(highlighted.amount)}
          </Text>
        </View>
      )}
    </View>
  );
}

// ─── Monthly Trends Chart ────────────────────────────────────────────────────

interface MonthlyTrendsChartProps {
  trends: MonthlyTrend[];
  layout: ResponsiveLayout;
}

function MonthlyTrendsChart({ trends, layout }: MonthlyTrendsChartProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';

  if (trends.length === 0) {
    return (
      <View style={[neuSurface(scheme, 'raised'), styles.chartCard]}>
        <Text style={[styles.chartTitle, { color: colors.textPrimary }]}>Tendencia de Ingresos y Gastos</Text>
        <Text style={[styles.emptyChartText, { color: colors.textTertiary }]}>No hay datos de tendencia disponibles.</Text>
      </View>
    );
  }

  const labels = trends.map((t) => formatMonth(t.month));
  const incomeData = trends.map((t) => t.totalIncome / 100);
  const expenseData = trends.map((t) => t.totalExpense / 100);

  const hasData = incomeData.some((v) => v > 0) || expenseData.some((v) => v > 0);

  if (!hasData) {
    return (
      <View style={[neuSurface(scheme, 'raised'), styles.chartCard]}>
        <Text style={[styles.chartTitle, { color: colors.textPrimary }]}>Tendencia de Ingresos y Gastos</Text>
        <Text style={[styles.emptyChartText, { color: colors.textTertiary }]}>Aún no hay movimientos para mostrar tendencias.</Text>
      </View>
    );
  }

  // react-native-chart-kit needs at least 2 data points to render correctly
  const safeLabels = labels.length < 2 ? [...labels, ''] : labels;
  const safeIncome = incomeData.length < 2
    ? [...incomeData, incomeData[incomeData.length - 1] ?? 0]
    : incomeData;
  const safeExpense = expenseData.length < 2
    ? [...expenseData, expenseData[expenseData.length - 1] ?? 0]
    : expenseData;

  const lineData = {
    labels: safeLabels,
    datasets: [
      {
        data: safeIncome,
        color: (opacity = 1) => `rgba(46, 173, 93, ${opacity})`,
        strokeWidth: 2,
      },
      {
        data: safeExpense,
        color: (opacity = 1) => `rgba(231, 102, 102, ${opacity})`,
        strokeWidth: 2,
      },
    ],
    legend: ['Ingresos', 'Gastos'],
  };

  // Use a responsive chart width
  const chartWidth = Platform.OS === 'web' && layout.isDesktop
    ? Math.max(Math.min(layout.contentMaxWidth / 2 - 80, 440), 280)
    : CHART_WIDTH;

  // LineChart from react-native-chart-kit crashes on web — use SimpleLineChart instead
  if (Platform.OS === 'web') {
    return (
      <View style={[neuSurface(scheme, 'raised'), styles.chartCard, { overflow: 'hidden' }]}>
        <Text style={[styles.chartTitle, { color: colors.textPrimary }]}>Tendencia de Ingresos y Gastos</Text>
        <SimpleLineChart
          labels={labels}
          datasets={[
            { data: incomeData, color: colors.greenEarns, label: 'Ingresos' },
            { data: expenseData, color: colors.redExpenses, label: 'Gastos' },
          ]}
          width={chartWidth}
          height={220}
        />
      </View>
    );
  }

  return (
    <View style={[neuSurface(scheme, 'raised'), styles.chartCard, { overflow: 'hidden' }]}>
      <Text style={[styles.chartTitle, { color: colors.textPrimary }]}>Tendencia de Ingresos y Gastos</Text>
      {chartWidth > 0 && (
        <LineChart
          data={lineData}
          width={chartWidth}
          height={220}
          chartConfig={{
            backgroundColor: colors.cardBackground,
            backgroundGradientFrom: colors.cardBackground,
            backgroundGradientTo: colors.cardBackground,
            decimalPlaces: 0,
            color: (opacity = 1) => `rgba(74, 144, 217, ${opacity})`,
            labelColor: () => colors.textPrimary,
            style: { borderRadius: 8 },
            propsForDots: {
              r: '4',
              strokeWidth: '1',
              stroke: colors.primary,
            },
          }}
          bezier
          style={styles.lineChart}
        />
      )}
    </View>
  );
}

// ─── Budget Progress Section ─────────────────────────────────────────────────

interface BudgetProgressSectionProps {
  budgets: BudgetConsumption[];
}

function BudgetProgressSection({ budgets }: BudgetProgressSectionProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';

  if (budgets.length === 0) {
    return (
      <View style={[neuSurface(scheme, 'raised'), styles.sectionCard]}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Presupuestos Activos</Text>
        <Text style={[styles.emptyChartText, { color: colors.textTertiary }]}>No hay presupuestos activos.</Text>
      </View>
    );
  }

  return (
    <View style={[neuSurface(scheme, 'raised'), styles.sectionCard]}>
      <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Presupuestos Activos</Text>
      {budgets.map((budget) => (
        <BudgetProgressBar key={budget.budgetId} budget={budget} />
      ))}
    </View>
  );
}

interface BudgetProgressBarProps {
  budget: BudgetConsumption;
}

function BudgetProgressBar({ budget }: BudgetProgressBarProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';
  const percentage = Math.min(budget.percentage, 100);
  const barColor = budget.isOverBudget
    ? colors.redExpenses
    : budget.isAtThreshold
      ? colors.tertiary
      : colors.greenEarns;

  return (
    <View style={styles.budgetItem}>
      <View style={styles.budgetHeader}>
        <Text style={[styles.budgetCategory, { color: colors.textPrimary }]}>{(budget as any).categoryName ?? budget.categoryId}</Text>
        <Text style={[styles.budgetAmount, { color: colors.textSecondary }]}>
          {formatMoney(budget.spent)} / {formatMoney(budget.limit)}
        </Text>
      </View>
      <View style={[neuProgress(scheme), styles.progressBarBackground]}>
        <View
          style={[
            styles.progressBarFill,
            { width: `${percentage}%`, backgroundColor: barColor },
          ]}
        />
      </View>
      <Text style={[styles.budgetPercentage, { color: barColor }]}>
        {budget.percentage.toFixed(1)}%
        {budget.isOverBudget && ' - ¡Excedido!'}
      </Text>
    </View>
  );
}

// ─── Recent Transactions Section ─────────────────────────────────────────────

interface RecentTransactionsSectionProps {
  transactions: Transaction[];
}

function RecentTransactionsSection({ transactions }: RecentTransactionsSectionProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';

  if (transactions.length === 0) {
    return (
      <View style={[neuSurface(scheme, 'raised'), styles.sectionCard]}>
        <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Últimos Movimientos</Text>
        <Text style={[styles.emptyChartText, { color: colors.textTertiary }]}>No hay movimientos recientes.</Text>
      </View>
    );
  }

  return (
    <View style={[neuSurface(scheme, 'raised'), styles.sectionCard]}>
      <Text style={[styles.sectionTitle, { color: colors.textPrimary }]}>Últimos Movimientos</Text>
      <FlatList
        data={transactions}
        keyExtractor={(item) => item.id}
        scrollEnabled={false}
        renderItem={({ item }) => <TransactionRow transaction={item} />}
      />
    </View>
  );
}

interface TransactionRowProps {
  transaction: Transaction;
}

function TransactionRow({ transaction }: TransactionRowProps) {
  const colors = useThemeColors();
  const scheme = useIsDarkTheme() ? 'dark' : 'light';
  const isExpense = transaction.type === 'expense';
  const sign = isExpense ? '-' : '+';
  const color = isExpense ? colors.redExpenses : colors.greenEarns;

  return (
    <View style={[styles.transactionRow, { borderBottomColor: colors.borderInset }]}>
      <View style={styles.transactionInfo}>
        <Text style={[styles.transactionDescription, { color: colors.textPrimary }]}>
          {transaction.description || (isExpense ? 'Gasto' : 'Ingreso')}
        </Text>
        <Text style={[styles.transactionDate, { color: colors.textTertiary }]}>{formatDate(transaction.date)}</Text>
      </View>
      <Text style={[styles.transactionAmount, { color }]}>
        {sign}{formatMoney(transaction.amount)}
      </Text>
    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  contentContainer: {
    padding: 16,
    paddingBottom: 32,
  },
  loadingContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 16,
  },
  emptyContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  emptyText: {
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 16,
  },
  retryButton: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 8,
  },
  retryButtonText: {
    fontSize: 16,
    fontWeight: '600',
  },

  // Date Range Selector
  dateRangeContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginBottom: 16,
    gap: 8,
  },
  dateRangeButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
  },
  dateRangeButtonText: {
    fontSize: 14,
    fontWeight: '500',
  },
  dateRangeButtonTextActive: {
    fontWeight: '600',
  },

  // Balance Card
  balanceCard: {
    borderRadius: 16,
    padding: 24,
    alignItems: 'center',
    marginBottom: 16,
  },
  balanceLabel: {
    fontSize: 14,
    color: 'rgba(255,255,255,0.8)',
    marginBottom: 4,
  },
  balanceAmount: {
    fontSize: 32,
    fontWeight: '700',
  },
  negativeAmount: {
    color: '#FFCDD2',
  },

  // Chart Cards
  chartCard: {
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  chartTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 12,
  },
  emptyChartText: {
    fontSize: 14,
    textAlign: 'center',
    paddingVertical: 24,
  },
  lineChart: {
    borderRadius: 8,
    marginLeft: -8,
  },

  // Donut chart
  donutWrap: {
    alignItems: 'center',
    marginBottom: 8,
  },
  donutLegend: {
    marginTop: 4,
  },
  donutLegendRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderRadius: 8,
    paddingHorizontal: 8,
  },
  donutLegendDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    marginRight: 8,
  },
  donutLegendLabel: {
    fontSize: 13,
    flex: 1,
  },
  donutLegendValue: {
    fontSize: 13,
    fontWeight: '600',
  },
  donutHighlight: {
    marginTop: 8,
    padding: 8,
    borderRadius: 8,
  },
  donutHighlightText: {
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },

  // Section Card
  sectionCard: {
    borderRadius: 12,
    padding: 16,
    marginBottom: 16,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '600',
    marginBottom: 12,
  },

  seeAllButton: {
    alignItems: 'center',
    paddingTop: 12,
  },
  seeAllText: {
    fontSize: 14,
    fontWeight: '600',
  },

  // Budget Progress
  budgetItem: {
    marginBottom: 12,
  },
  budgetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  budgetCategory: {
    fontSize: 14,
    fontWeight: '500',
  },
  budgetAmount: {
    fontSize: 12,
  },
  progressBarBackground: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 4,
  },
  budgetPercentage: {
    fontSize: 12,
    marginTop: 2,
    fontWeight: '500',
  },

  // Transactions
  transactionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  transactionInfo: {
    flex: 1,
  },
  transactionDescription: {
    fontSize: 14,
    fontWeight: '500',
  },
  transactionDate: {
    fontSize: 12,
    marginTop: 2,
  },
  transactionAmount: {
    fontSize: 14,
    fontWeight: '600',
  },
});

// ─── Desktop-specific Styles ─────────────────────────────────────────────────

const desktopStyles = StyleSheet.create({
  gridRow: {
    flexDirection: 'row',
    gap: 16,
    marginBottom: 16,
  },
  gridCol: {
    flex: 1,
  },
});
