import type { Session } from '@supabase/supabase-js';
import type {
  AttendanceInput,
  DeleteEventGuestInput,
  EventCreateInput,
  EventDetail,
  EventDuplicateInput,
  EventGuestInput,
  EventSummary,
  EventTeam,
  EventVotingState,
  EventUpdateInput,
  GenerateTeamsInput,
  GuestAttendanceInput,
  OverrideAwardInput,
  RsvpInput,
  TeamAdjustmentInput,
  VoteInput,
  VotingStatusInput,
} from './events';
import type { CreateFineInput, CreateFinesInput, CreateFineTypeInput, FineBoxState, ReportFinePaymentInput, UpdateFineStatusInput, UpdateFineTypeInput } from './fines';
import { createSupabaseBrowserClient } from './supabase';
import { DEFAULT_TEAM_ID, type AdminMemberUpdateInput, type MemberProfile, type MemberRegistrationInput } from './member-options';
import type { PracticePaymentState } from './practice-payments';
import type { AnnualAwardsState, AnnualAwardsResults, AwardVote, ManageAwardSurvey } from './annual-awards';
import type { AttendanceRanking } from './attendance-ranking';
import type { UnpaidPractice } from './practice-payments';
import type { AnnouncementDraft, NotificationSettings, NotificationState, PushSubscriptionInput } from './notifications';

export type SessionState = {
  hasAccess: boolean;
  selectedMember: MemberProfile | null;
  members: MemberProfile[];
};

export type Phase1Api = {
  ensureAnonymousSession: () => Promise<Session | null>;
  getSessionState: () => Promise<SessionState>;
  verifyTeamPassword: (password: string) => Promise<void>;
  registerMember: (input: MemberRegistrationInput) => Promise<void>;
  updateMember: (input: AdminMemberUpdateInput) => Promise<void>;
  selectProfile: (memberId: string, profilePassword?: string) => Promise<void>;
  listEvents: () => Promise<EventSummary[]>;
  listAnalyticsEvents: (seasonYear: number) => Promise<EventSummary[]>;
  getEventDetail: (eventId: string) => Promise<EventDetail>;
  createEvent: (input: EventCreateInput) => Promise<string>;
  updateEvent: (input: EventUpdateInput) => Promise<string>;
  duplicateEvent: (input: EventDuplicateInput) => Promise<string>;
  updateRsvp: (input: RsvpInput) => Promise<void>;
  createEventGuest: (input: EventGuestInput) => Promise<string>;
  deleteEventGuest: (input: DeleteEventGuestInput) => Promise<void>;
  updateAttendance: (input: AttendanceInput) => Promise<void>;
  updateGuestAttendance: (input: GuestAttendanceInput) => Promise<void>;
  getEventTeams: (eventId: string) => Promise<EventTeam[]>;
  generateTeams: (input: GenerateTeamsInput) => Promise<EventTeam[]>;
  adjustTeam: (input: TeamAdjustmentInput) => Promise<EventTeam[]>;
  getEventVoting: (eventId: string) => Promise<EventVotingState>;
  submitVote: (input: VoteInput) => Promise<EventVotingState>;
  setVotingStatus: (input: VotingStatusInput) => Promise<EventVotingState>;
  overrideAward: (input: OverrideAwardInput) => Promise<EventVotingState>;
  getFineBox: () => Promise<FineBoxState>;
  reportFinePayment: (input: ReportFinePaymentInput) => Promise<FineBoxState>;
  createFine: (input: CreateFineInput) => Promise<FineBoxState>;
  createFines: (input: CreateFinesInput) => Promise<FineBoxState>;
  updateFineStatus: (input: UpdateFineStatusInput) => Promise<FineBoxState>;
  createFineType: (input: CreateFineTypeInput) => Promise<FineBoxState>;
  updateFineType: (input: UpdateFineTypeInput) => Promise<FineBoxState>;
  getPracticePayment: () => Promise<PracticePaymentState>;
  getPracticePaymentHistory: () => Promise<PracticePaymentState['practiceHistory']>;
  getMyUnpaidPractices: () => Promise<UnpaidPractice[]>;
  markPracticePaymentPaid: (eventId: string) => Promise<PracticePaymentState>;
  getAnnualAwards: (year: number) => Promise<AnnualAwardsState>;
  saveAnnualAwardVote: (surveyId: string, vote: AwardVote) => Promise<void>;
  manageAnnualAwards: (input: ManageAwardSurvey) => Promise<void>;
  getAnnualAwardResults: (surveyId: string) => Promise<AnnualAwardsResults>;
  getAttendanceRanking: (year: number | null) => Promise<AttendanceRanking>;
  getNotifications: (endpoint: string | null) => Promise<NotificationState>;
  savePushSubscription: (subscription: PushSubscriptionInput) => Promise<void>;
  disablePushSubscription: (endpoint: string) => Promise<void>;
  saveNotificationSettings: (settings: NotificationSettings) => Promise<void>;
  previewAnnouncement: (draft: AnnouncementDraft) => Promise<{ recipients: number }>;
  sendAnnouncement: (draft: AnnouncementDraft, requestId: string) => Promise<{ recipients: number }>;
  sendTestNotification: () => Promise<void>;
};

let supabaseClient: ReturnType<typeof createSupabaseBrowserClient> | null = null;

function getSupabase() {
  supabaseClient ??= createSupabaseBrowserClient();
  return supabaseClient;
}

async function invokeFunction<T>(name: string, body: Record<string, unknown>) {
  const supabase = getSupabase();
  const { data, error } = await supabase.functions.invoke<T & { ok?: boolean; error?: string }>(name, {
    body: { teamId: DEFAULT_TEAM_ID, ...body },
  });

  if (error) {
    throw new Error(await getFunctionErrorMessage(error, data));
  }

  if (data?.ok === false) {
    throw new Error(data.error ?? 'Request failed');
  }

  return data as T;
}

async function getFunctionErrorMessage(error: Error, data: { error?: string } | null) {
  if (data?.error) return data.error;

  const context = 'context' in error ? error.context : null;
  if (context instanceof Response) {
    try {
      const body = (await context.clone().json()) as { error?: unknown };
      if (typeof body.error === 'string' && body.error.trim()) return body.error;
    } catch {
      // Fall back to the Supabase client message below.
    }
  }

  return error.message;
}

function normalizePracticePaymentState(value: Partial<PracticePaymentState> | null | undefined): PracticePaymentState {
  const totals = value?.totals;

  return {
    canTrackPayments: value?.canTrackPayments,
    event: value?.event ?? null,
    myPayment: value?.myPayment ?? null,
    adminPayments: Array.isArray(value?.adminPayments) ? value.adminPayments : [],
    practiceHistory: Array.isArray(value?.practiceHistory) ? value.practiceHistory : [],
    totals: {
      expected_total_dkk: totals?.expected_total_dkk ?? 0,
      paid_total_dkk: totals?.paid_total_dkk ?? 0,
      unpaid_total_dkk: totals?.unpaid_total_dkk ?? 0,
      paid_count: totals?.paid_count ?? 0,
      unpaid_count: totals?.unpaid_count ?? 0,
      exempt_count: totals?.exempt_count ?? 0,
    },
  };
}

export const phase1Api: Phase1Api = {
  async getNotifications(endpoint) { return (await invokeFunction<{ result: NotificationState }>('notifications', { action: 'state', endpoint })).result; },
  async savePushSubscription(subscription) { await invokeFunction('notifications', { action: 'subscribe', subscription }); },
  async disablePushSubscription(endpoint) { await invokeFunction('notifications', { action: 'unsubscribe', endpoint }); },
  async saveNotificationSettings(settings) { await invokeFunction('notifications', { action: 'settings', settings }); },
  async previewAnnouncement(draft) { return (await invokeFunction<{ result: { recipients: number } }>('notifications', { action: 'preview', ...draft })).result; },
  async sendAnnouncement(draft, requestId) { return (await invokeFunction<{ result: { recipients: number } }>('notifications', { action: 'send', ...draft, requestId })).result; },
  async sendTestNotification() { await invokeFunction('notifications', { action: 'test' }); },
  async getAttendanceRanking(year) {
    return (await invokeFunction<{ ranking: AttendanceRanking }>('attendance-ranking', { year })).ranking;
  },
  async getAnnualAwards(year) {
    return (await invokeFunction<{ state: AnnualAwardsState }>('annual-awards', { action: 'state', year })).state;
  },
  async saveAnnualAwardVote(surveyId, vote) {
    await invokeFunction('annual-awards', { action: 'vote', surveyId, ...vote });
  },
  async manageAnnualAwards(input) {
    await invokeFunction('annual-awards', { action: 'manage', ...input });
  },
  async getAnnualAwardResults(surveyId) {
    return (await invokeFunction<{ results: AnnualAwardsResults }>('annual-awards', { action: 'results', surveyId })).results;
  },
  async ensureAnonymousSession() {
    const supabase = getSupabase();
    const { data: current } = await supabase.auth.getSession();
    if (current.session) return current.session;

    const { data, error } = await supabase.auth.signInAnonymously();
    if (error) throw new Error(error.message);
    return data.session;
  },

  async getSessionState() {
    return invokeFunction<SessionState>('session-state', {});
  },

  async verifyTeamPassword(password: string) {
    await invokeFunction('verify-team-password', { password });
  },

  async registerMember(input: MemberRegistrationInput) {
    await invokeFunction('register-member', input);
  },

  async updateMember(input: AdminMemberUpdateInput) {
    await invokeFunction('update-member', input);
  },

  async selectProfile(memberId: string, profilePassword?: string) {
    await invokeFunction('select-profile', { memberId, profilePassword });
  },

  async listEvents() {
    const data = await invokeFunction<{ events: EventSummary[] }>('events-list', {});
    return data.events;
  },

  async listAnalyticsEvents(seasonYear: number) {
    const data = await invokeFunction<{ events: EventSummary[] }>('analytics-events-list', { seasonYear });
    return data.events;
  },

  async getEventDetail(eventId: string) {
    const data = await invokeFunction<{ detail: EventDetail }>('event-detail', { eventId });
    return data.detail;
  },

  async createEvent(input: EventCreateInput) {
    const data = await invokeFunction<{ eventId: string }>('create-event', input);
    return data.eventId;
  },

  async updateEvent(input: EventUpdateInput) {
    const data = await invokeFunction<{ eventId: string }>('update-event', input);
    return data.eventId;
  },

  async duplicateEvent(input: EventDuplicateInput) {
    const data = await invokeFunction<{ eventId: string }>('duplicate-event', input);
    return data.eventId;
  },

  async updateRsvp(input: RsvpInput) {
    await invokeFunction('update-rsvp', input);
  },

  async createEventGuest(input: EventGuestInput) {
    const data = await invokeFunction<{ eventGuestId: string }>('create-event-guest', input);
    return data.eventGuestId;
  },

  async deleteEventGuest(input: DeleteEventGuestInput) {
    await invokeFunction('delete-event-guest', input);
  },

  async updateAttendance(input: AttendanceInput) {
    await invokeFunction('update-attendance', input);
  },

  async updateGuestAttendance(input: GuestAttendanceInput) {
    await invokeFunction('update-guest-attendance', input);
  },

  async getEventTeams(eventId: string) {
    const data = await invokeFunction<{ teams: EventTeam[] }>('get-event-teams', { eventId });
    return data.teams;
  },

  async generateTeams(input: GenerateTeamsInput) {
    const data = await invokeFunction<{ teams: EventTeam[] }>('generate-teams', input);
    return data.teams;
  },

  async adjustTeam(input: TeamAdjustmentInput) {
    const data = await invokeFunction<{ teams: EventTeam[] }>('adjust-team', input);
    return data.teams;
  },

  async getEventVoting(eventId: string) {
    const data = await invokeFunction<{ voting: EventVotingState }>('event-voting', { eventId });
    return data.voting;
  },

  async submitVote(input: VoteInput) {
    const data = await invokeFunction<{ voting: EventVotingState }>('submit-vote', input);
    return data.voting;
  },

  async setVotingStatus(input: VotingStatusInput) {
    const data = await invokeFunction<{ voting: EventVotingState }>('set-voting-status', input);
    return data.voting;
  },

  async overrideAward(input: OverrideAwardInput) {
    const data = await invokeFunction<{ voting: EventVotingState }>('override-award', input);
    return data.voting;
  },

  async getFineBox() {
    const data = await invokeFunction<{ fineBox: FineBoxState }>('fine-box', {});
    return data.fineBox;
  },

  async reportFinePayment(input: ReportFinePaymentInput) {
    const data = await invokeFunction<{ fineBox: FineBoxState }>('report-fine-payment', input);
    return data.fineBox;
  },

  async createFine(input: CreateFineInput) {
    const data = await invokeFunction<{ fineBox: FineBoxState }>('create-fine', input);
    return data.fineBox;
  },

  async createFines(input: CreateFinesInput) {
    const data = await invokeFunction<{ fineBox: FineBoxState }>('create-fines-batch', input);
    return data.fineBox;
  },

  async updateFineStatus(input: UpdateFineStatusInput) {
    const data = await invokeFunction<{ fineBox: FineBoxState }>('update-fine-status', input);
    return data.fineBox;
  },

  async createFineType(input: CreateFineTypeInput) {
    const data = await invokeFunction<{ fineBox: FineBoxState }>('create-fine-type', input);
    return data.fineBox;
  },

  async updateFineType(input: UpdateFineTypeInput) {
    const data = await invokeFunction<{ fineBox: FineBoxState }>('update-fine-type', input);
    return data.fineBox;
  },

  async getPracticePayment() {
    const data = await invokeFunction<{ practicePayment: Partial<PracticePaymentState> }>('practice-payment-state', { section: 'current' });
    return normalizePracticePaymentState(data.practicePayment);
  },

  async getPracticePaymentHistory() {
    const data = await invokeFunction<{ practiceHistory: PracticePaymentState['practiceHistory'] }>('practice-payment-state', { section: 'history' });
    return Array.isArray(data.practiceHistory) ? data.practiceHistory : [];
  },

  async getMyUnpaidPractices() {
    return (await invokeFunction<{ unpaidPractices: UnpaidPractice[] }>('practice-payment-state', { section: 'my-unpaid' })).unpaidPractices;
  },

  async markPracticePaymentPaid(eventId: string) {
    const data = await invokeFunction<{ practicePayment: Partial<PracticePaymentState> }>('mark-practice-payment-paid', { eventId });
    return normalizePracticePaymentState(data.practicePayment);
  },
};
