import mongoose from 'mongoose';

/** Invitations stored before they carried a role keep giving MEMBER. */
export async function up(db: mongoose.Connection) {
  await db.collection('organizationInvitations').updateMany({ role: { $exists: false } }, { $set: { role: 'MEMBER' } });
}

// Roles chosen after the migration are kept: a MEMBER link reads the same without the field.
export async function down(_db: mongoose.Connection) {}
