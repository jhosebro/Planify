import { supabase } from '@/lib/supabase';
import { useAuthStore } from '@/store/authStore';
import type { PaySchedule } from '@/types';

// ─── Date helpers ────────────────────────────────────────────────────────────
// DATE columns are calendar days in the user's local time; toISOString() would
// shift them to UTC (in Colombia, after 7 p. m. it saved tomorrow).

export function toLocalDateString(d: Date): string {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function fromLocalDateString(s: string): Date {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
}

// ─── Types ───────────────────────────────────────────────────────────────────

export interface TrackingList {
  id: string;
  userId: string;
  name: string;
  description?: string;
  color: string;
  icon: string;
  /** ID del presupuesto vinculado (opcional) */
  linkedBudgetId?: string;
  itemCount: number;
  pendingCount: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface TrackingItem {
  id: string;
  listId: string;
  userId: string;
  name: string;
  /** Precio en centavos */
  price: number;
  /** Fecha de última compra */
  lastPurchaseDate?: Date;
  /** Duración promedio en días */
  averageDurationDays?: number;
  /** Fecha estimada de próxima compra (calculada) */
  nextPurchaseDate?: Date;
  /** Si necesita ser comprado */
  needsToBuy: boolean;
  /** Notas adicionales */
  notes?: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateTrackingListInput {
  name: string;
  description?: string;
  color?: string;
  icon?: string;
  linkedBudgetId?: string | null;
}

export interface CreateTrackingItemInput {
  listId: string;
  name: string;
  price: number;
  lastPurchaseDate?: Date;
  averageDurationDays?: number;
  needsToBuy?: boolean;
  notes?: string;
}

export interface UpdateTrackingItemInput {
  name?: string;
  price?: number;
  lastPurchaseDate?: Date | null;
  averageDurationDays?: number | null;
  needsToBuy?: boolean;
  notes?: string | null;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function getUserId(): string {
  const userId = useAuthStore.getState().userId;
  if (!userId) throw new Error('User not authenticated');
  return userId;
}

function calculateNextPurchaseDate(lastPurchaseDate?: Date, averageDurationDays?: number): Date | undefined {
  if (!lastPurchaseDate || !averageDurationDays) return undefined;
  const next = new Date(lastPurchaseDate);
  next.setDate(next.getDate() + averageDurationDays);
  return next;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Days the item really lasted, blended 50/50 with the previous average so one
 * odd purchase doesn't swing it. Same-day re-purchases keep the old average.
 */
export function learnDurationDays(
  lastPurchaseDate: Date | undefined,
  averageDurationDays: number | undefined,
  today: Date,
): number | undefined {
  if (!lastPurchaseDate) return averageDurationDays;
  const elapsed = Math.round((today.getTime() - lastPurchaseDate.getTime()) / DAY_MS);
  if (elapsed < 1) return averageDurationDays;
  return averageDurationDays ? Math.round((averageDurationDays + elapsed) / 2) : elapsed;
}

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function isPayday(d: Date, s: PaySchedule): boolean {
  const monthEnd = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  switch (s.frequency) {
    case 'monthly': return d.getDate() === Math.min(s.day, monthEnd);
    case 'biweekly': return d.getDate() === 15 || d.getDate() === Math.min(30, monthEnd);
    case 'weekly': return d.getDay() === s.day;
  }
}

/** First payday after today (start of that day). Every schedule pays at least once in 31 days. */
export function nextPayday(s: PaySchedule, now: Date): Date {
  const d = startOfDay(now);
  for (let i = 1; i <= 31; i++) {
    d.setDate(d.getDate() + 1);
    if (isPayday(d, s)) return d;
  }
  return d;
}

/** Latest payday on or before today (start of that day). */
export function lastPayday(s: PaySchedule, now: Date): Date {
  const d = startOfDay(now);
  for (let i = 0; i <= 31 && !isPayday(d, s); i++) d.setDate(d.getDate() - 1);
  return d;
}

/**
 * Should be flagged "por comprar":
 * - it already ran out and nobody touched it since, or
 * - with a pay schedule: it runs out before the next payday and nobody touched it
 *   since the current pay period began (so it shows up on payday, and a manual
 *   uncheck or a purchase within the period sticks).
 */
export function isDueForRestock(item: TrackingItem, now: Date, schedule?: PaySchedule | null): boolean {
  const next = item.nextPurchaseDate;
  if (item.needsToBuy || !next) return false;
  if (next <= now && item.updatedAt < next) return true;
  return !!schedule && next <= nextPayday(schedule, now) && item.updatedAt < lastPayday(schedule, now);
}

/** Average days between purchases on distinct days; undefined with fewer than two. */
export function averageGapDays(dates: Date[]): number | undefined {
  const days = [...new Set(dates.map(toLocalDateString))].sort().map(fromLocalDateString);
  if (days.length < 2) return undefined;
  const span = (days[days.length - 1].getTime() - days[0].getTime()) / DAY_MS;
  return Math.round(span / (days.length - 1));
}

// ─── Service ─────────────────────────────────────────────────────────────────

export class TrackingService {
  // ─── Lists ───────────────────────────────────────────────────────────────

  async createList(input: CreateTrackingListInput): Promise<TrackingList> {
    const userId = getUserId();

    const { data, error } = await supabase
      .from('tracking_lists')
      .insert({
        user_id: userId,
        name: input.name,
        description: input.description ?? null,
        color: input.color ?? '#007DC3',
        icon: input.icon ?? 'clipboard-list',
        linked_budget_id: input.linkedBudgetId ?? null,
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return this.mapList(data);
  }

  async getAllLists(): Promise<TrackingList[]> {
    const userId = getUserId();

    const { data, error } = await supabase
      .from('tracking_lists')
      .select()
      .eq('user_id', userId)
      .order('name', { ascending: true });

    if (error) throw new Error(error.message);

    const lists = (data ?? []).map(this.mapList);

    // Get counts for each list
    for (const list of lists) {
      const { count: totalCount } = await supabase
        .from('tracking_items')
        .select('*', { count: 'exact', head: true })
        .eq('list_id', list.id);

      const { count: pendingCount } = await supabase
        .from('tracking_items')
        .select('*', { count: 'exact', head: true })
        .eq('list_id', list.id)
        .eq('needs_to_buy', true);

      list.itemCount = totalCount ?? 0;
      list.pendingCount = pendingCount ?? 0;
    }

    return lists;
  }

  async getListById(id: string): Promise<TrackingList | null> {
    const { data, error } = await supabase
      .from('tracking_lists')
      .select()
      .eq('id', id)
      .single();

    if (error) return null;
    return this.mapList(data);
  }

  async updateList(id: string, input: Partial<CreateTrackingListInput>): Promise<TrackingList> {
    const updates: any = { updated_at: new Date().toISOString() };
    if (input.name) updates.name = input.name;
    if (input.description !== undefined) updates.description = input.description || null;
    if (input.color) updates.color = input.color;
    if (input.icon) updates.icon = input.icon;
    if (input.linkedBudgetId !== undefined) updates.linked_budget_id = input.linkedBudgetId ?? null;

    const { data, error } = await supabase
      .from('tracking_lists')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return this.mapList(data);
  }

  async deleteList(id: string): Promise<void> {
    // Items will be cascade deleted via FK
    const { error } = await supabase.from('tracking_lists').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  // ─── Items ───────────────────────────────────────────────────────────────

  async createItem(input: CreateTrackingItemInput): Promise<TrackingItem> {
    const userId = getUserId();

    const { data, error } = await supabase
      .from('tracking_items')
      .insert({
        list_id: input.listId,
        user_id: userId,
        name: input.name,
        price: input.price,
        last_purchase_date: (input.lastPurchaseDate ? toLocalDateString(input.lastPurchaseDate) : null),
        average_duration_days: input.averageDurationDays ?? null,
        needs_to_buy: input.needsToBuy ?? false,
        notes: input.notes ?? null,
      })
      .select()
      .single();

    if (error) throw new Error(error.message);
    return this.mapItem(data);
  }

  async getItemsByList(listId: string): Promise<TrackingItem[]> {
    const { data, error } = await supabase
      .from('tracking_items')
      .select()
      .eq('list_id', listId)
      .order('needs_to_buy', { ascending: false })
      .order('name', { ascending: true });

    if (error) throw new Error(error.message);
    const items = (data ?? []).map(this.mapItem);
    await this.flagDue(items, await this.getPaySchedule());
    return items;
  }

  /** Everything the user has to buy across all lists, for the home screen. */
  async getPendingItems(): Promise<(TrackingItem & { listName: string })[]> {
    const { data, error } = await supabase
      .from('tracking_items')
      .select('*, tracking_lists(name)')
      .eq('user_id', getUserId())
      .order('name', { ascending: true });
    if (error) throw new Error(error.message);
    const rows = data ?? [];
    const items = rows.map((r: any) => ({ ...this.mapItem(r), listName: r.tracking_lists?.name ?? '' }));
    await this.flagDue(items.filter((i) => !i.needsToBuy), await this.getPaySchedule());
    return items.filter((i) => i.needsToBuy);
  }

  /**
   * Runs on login / app start: learns missing averages from purchase history,
   * then flags everything that must be bought before the next payday.
   */
  async refreshPending(): Promise<void> {
    const userId = getUserId();
    const { data, error } = await supabase
      .from('tracking_items')
      .select()
      .eq('user_id', userId)
      .eq('needs_to_buy', false);
    if (error) throw new Error(error.message);
    const items = (data ?? []).map(this.mapItem);
    await this.backfillAverages(userId, items);
    await this.flagDue(items, await this.getPaySchedule());
  }

  private async getPaySchedule(): Promise<PaySchedule | null> {
    const { data, error } = await supabase
      .from('profiles')
      .select('pay_frequency, pay_day')
      .eq('user_id', getUserId())
      .maybeSingle();
    // Columns missing (migration not run) or no profile: keep the "already ran out" rule only
    if (error || !data?.pay_frequency) return null;
    return { frequency: data.pay_frequency, day: data.pay_day ?? 0 };
  }

  private async flagDue(items: TrackingItem[], schedule: PaySchedule | null): Promise<void> {
    const now = new Date();
    const dueIds = items.filter((i) => isDueForRestock(i, now, schedule)).map((i) => i.id);
    if (dueIds.length === 0) return;
    const { error } = await supabase
      .from('tracking_items')
      .update({ needs_to_buy: true, updated_at: now.toISOString() })
      .in('id', dueIds);
    if (error) console.error('Error flagging due items:', error);
    else for (const i of items) if (dueIds.includes(i.id)) i.needsToBuy = true;
  }

  /**
   * Items with no average yet: derive it from the "Compra: <nombre>" expenses
   * created when marking purchases. Leaves updated_at alone so flagging still works.
   * shortcut: matches by name, so same-named items in two lists share history.
   */
  private async backfillAverages(userId: string, items: TrackingItem[]): Promise<void> {
    const missing = items.filter((i) => !i.averageDurationDays);
    if (missing.length === 0) return;
    const { data, error } = await supabase
      .from('transactions')
      .select('description, date')
      .eq('user_id', userId)
      .eq('type', 'expense')
      .in('description', missing.map((i) => `Compra: ${i.name}`));
    if (error) {
      console.error('Error reading purchase history:', error);
      return;
    }
    for (const item of missing) {
      const dates = (data ?? [])
        .filter((t) => t.description === `Compra: ${item.name}`)
        .map((t) => new Date(t.date));
      const avg = averageGapDays(dates);
      if (!avg) continue;
      const last = new Date(Math.max(...dates.map((d) => d.getTime())));
      const lastPurchaseDate = item.lastPurchaseDate && item.lastPurchaseDate > last ? item.lastPurchaseDate : startOfDay(last);
      const { error: upError } = await supabase
        .from('tracking_items')
        .update({ average_duration_days: avg, last_purchase_date: toLocalDateString(lastPurchaseDate) })
        .eq('id', item.id);
      if (upError) {
        console.error('Error saving learned average:', upError);
        continue;
      }
      item.averageDurationDays = avg;
      item.lastPurchaseDate = lastPurchaseDate;
      item.nextPurchaseDate = calculateNextPurchaseDate(lastPurchaseDate, avg);
    }
  }

  async updateItem(id: string, input: UpdateTrackingItemInput): Promise<TrackingItem> {
    const updates: any = { updated_at: new Date().toISOString() };
    if (input.name !== undefined) updates.name = input.name;
    if (input.price !== undefined) updates.price = input.price;
    if (input.lastPurchaseDate !== undefined) {
      updates.last_purchase_date = input.lastPurchaseDate
        ? toLocalDateString(input.lastPurchaseDate)
        : null;
    }
    if (input.averageDurationDays !== undefined) {
      updates.average_duration_days = input.averageDurationDays;
    }
    if (input.needsToBuy !== undefined) updates.needs_to_buy = input.needsToBuy;
    if (input.notes !== undefined) updates.notes = input.notes;

    const { data, error } = await supabase
      .from('tracking_items')
      .update(updates)
      .eq('id', id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return this.mapItem(data);
  }

  async toggleNeedsToBuy(id: string): Promise<TrackingItem> {
    const { data: current } = await supabase
      .from('tracking_items')
      .select('needs_to_buy')
      .eq('id', id)
      .single();

    if (!current) throw new Error('Item no encontrado');

    const { data, error } = await supabase
      .from('tracking_items')
      .update({
        needs_to_buy: !current.needs_to_buy,
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return this.mapItem(data);
  }

  /** Marks bought today at the price paid, and learns how long it really lasted. */
  async markAsPurchased(item: TrackingItem, pricePaid: number): Promise<TrackingItem> {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const { data, error } = await supabase
      .from('tracking_items')
      .update({
        needs_to_buy: false,
        price: pricePaid,
        last_purchase_date: toLocalDateString(today),
        average_duration_days: learnDurationDays(item.lastPurchaseDate, item.averageDurationDays, today) ?? null,
        updated_at: now.toISOString(),
      })
      .eq('id', item.id)
      .select()
      .single();

    if (error) throw new Error(error.message);
    return this.mapItem(data);
  }

  async deleteItem(id: string): Promise<void> {
    const { error } = await supabase.from('tracking_items').delete().eq('id', id);
    if (error) throw new Error(error.message);
  }

  // ─── Mappers ─────────────────────────────────────────────────────────────

  private mapList(row: any): TrackingList {
    return {
      id: row.id,
      userId: row.user_id,
      name: row.name,
      description: row.description ?? undefined,
      color: row.color,
      icon: row.icon,
      linkedBudgetId: row.linked_budget_id ?? undefined,
      itemCount: 0,
      pendingCount: 0,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }

  private mapItem(row: any): TrackingItem {
    const lastPurchaseDate = row.last_purchase_date ? fromLocalDateString(row.last_purchase_date) : undefined;
    const averageDurationDays = row.average_duration_days ?? undefined;

    return {
      id: row.id,
      listId: row.list_id,
      userId: row.user_id,
      name: row.name,
      price: row.price,
      lastPurchaseDate,
      averageDurationDays,
      nextPurchaseDate: calculateNextPurchaseDate(lastPurchaseDate, averageDurationDays),
      needsToBuy: row.needs_to_buy,
      notes: row.notes ?? undefined,
      createdAt: new Date(row.created_at),
      updatedAt: new Date(row.updated_at),
    };
  }
}
