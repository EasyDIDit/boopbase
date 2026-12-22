import mongoose from 'mongoose';

const UserSchema = new mongoose.Schema({
  username: { type: String, required: true, unique: true },
  name: { type: String, required: true },
  bio: { type: String, default: '' },
  profileImage: { type: String, default: '' },
  backgroundImage: { type: String, default: '' },
  backgroundColor: { type: String, default: '#0a0a0a' },
  outerBackgroundColor: { type: String, default: '#C4CFDA' },
  innerBackgroundColor: { type: String, default: '#ffffff' },
  useThemeBackground: { type: Boolean, default: true },
  /** When true, the selected skin hero wins over an uploaded hero. */
  themeOverridesHero: { type: Boolean, default: false },
  themeId: { type: String, default: 'boop-classic' },
  /** Profile typeface. Independent of skin. */
  fontId: { type: String, default: 'boop' },
  buttonStyle: { type: String, default: 'solid' },
  links: [{
    id: { type: String },
    title: { type: String },
    url: { type: String },
    isActive: { type: Boolean, default: true },
    clicks: { type: Number, default: 0 },
    /** Small PNG or SVG shown on the left of this link. Never the profile or hero. */
    LNKimg: { type: String, default: '' },
    /** link = open URL. video = play their hosted video (YouTube, Vimeo, or direct file). We do not host it. */
    kind: { type: String, enum: ['link', 'video'], default: 'link' },
    tapUrl: { type: String, default: '' },
  }],
  /** Flexible social buttons — only entries here appear on the public card */
  socials: [{
    id: { type: String },
    platform: { type: String },
    url: { type: String },
  }],
  // Legacy fields kept for older profiles; new edits prefer socials[]
  instagram: { type: String, default: '' },
  tiktok: { type: String, default: '' },
  youtube: { type: String, default: '' },
  facebook: { type: String, default: '' },
  phone: { type: String, default: '' },
  email: { type: String, default: '' },
  company: { type: String, default: '' },
  title: { type: String, default: '' },
  address: { type: String, default: '' },
  password: { type: String, required: true },
  /**
   * Optional public contact email (owner-set). Goes into Add to Contacts when set.
   * Shown as an email icon on the public page only when showContactEmail is also true.
   * Separate from `email`, which is the private login email.
   */
  contactEmail: { type: String, default: '' },
  /** When true, the public page shows an email icon for contactEmail. Default off. vCard is unchanged. */
  showContactEmail: { type: Boolean, default: false },
  /**
   * Login email confirmed by link. Undefined on accounts made before verification existed.
   * Sold-card email matching requires true, so an unconfirmed address cannot claim someone else's Boop.
   */
  emailVerified: { type: Boolean },
  /** One-time token hashes (never the raw token). select:false keeps them out of every normal read. */
  emailVerifyTokenHash: { type: String, select: false },
  emailVerifyExpires: { type: Date, select: false },
  resetTokenHash: { type: String, select: false },
  resetTokenExpires: { type: Date, select: false },
  passwordChangedAt: { type: Date },
  /**
   * Two-step login (TOTP authenticator app), opt-in, for owner/admin accounts (Dec 16, 2026). Off until the account
   * enrolls at /owner/security. Secrets and recovery-code hashes are select:false, so normal reads never return them.
   */
  twoStepEnabled: { type: Boolean, default: false },
  twoStepEnabledAt: { type: Date },
  totpSecret: { type: String, select: false },
  totpPendingSecret: { type: String, select: false },
  totpPendingAt: { type: Date, select: false },
  totpLastStep: { type: Number, select: false },
  totpRecoveryHashes: { type: [String], select: false, default: undefined },
  views: { type: Number, default: 0 },
  /** Insights: Add to Contacts downloads and social icon taps (counted from launch of this feature). */
  contactSaves: { type: Number, default: 0 },
  socialTaps: { type: Number, default: 0 },
  /** Insights: per-day counters keyed YYYY-MM-DD (NY time): { v: views, t: link taps, s: social taps, c: contact saves }. */
  daily: { type: mongoose.Schema.Types.Mixed, default: {} },
  createdAt: { type: Date, default: Date.now },
  lastLogin: { type: Date, default: Date.now }
});

export default mongoose.models.User || mongoose.model('User', UserSchema);
