// Party Plot Booking: list everything created or changed in MongoDB after the SQL Server migration.
// Use it before rolling back to the SQL Server version, so these records can be re-entered there.
// Read-only: it changes nothing.
//
//   mongosh "mongodb+srv://<admin user>@<cluster>.mongodb.net/PartyPlotBooking" --file tools/rollback/changes-since-migration.js
//
// (The database name is taken from the connection string; without one, "PartyPlotBooking" is used.)

const target = db.getName() === 'test' ? db.getSiblingDB('PartyPlotBooking') : db;
const migration = target.meta.findOne({ _id: 'migration' });
if (!migration) {
  print('No migration record found in database "' + target.getName() + '". Nothing to compare against.');
  quit(1);
}

const since = migration.migratedAt;
// Dates are stored as the clock time in India (design D4), so print them without any time-zone conversion.
const show = (d) => (d ? d.toISOString().replace('T', ' ').slice(0, 16) : '');
const changed = { $or: [{ createdDate: { $gt: since } }, { modifiedDate: { $gt: since } }] };

print(`Database "${target.getName()}", migrated from ${migration.migratedFrom} at ${show(since)}`);
print('');

const customers = target.customers.find(changed).sort({ _id: 1 }).toArray();
print(`CUSTOMERS created or edited after the migration: ${customers.length}`);
for (const c of customers) {
  const what = c.createdDate > since ? 'NEW   ' : 'EDITED';
  print(`  ${what} id ${c._id} | ${c.customerName} | ${c.mobileNumber} | ${c.email ?? ''} | ${c.address ?? ''} | ${c.city ?? ''}` +
        ` | created ${show(c.createdDate)} | modified ${show(c.modifiedDate)}`);
}
print('');

const bookings = target.bookings.find(changed).sort({ _id: 1 }).toArray();
print(`BOOKINGS created or changed after the migration: ${bookings.length}`);
for (const b of bookings) {
  const what = b.createdDate > since ? 'NEW    ' : 'CHANGED';
  const customer = target.customers.findOne({ _id: b.customerId }) ?? {};
  print(`  ${what} id ${b._id} | ${b.bookingNumber} | customer ${b.customerId} ${customer.customerName ?? '?'} | ${b.eventName}` +
        ` | ${show(b.startDateTime)} → ${show(b.endDateTime)} | total ${b.totalAmount} | advance ${b.advanceAmount}` +
        ` | ${b.status} | notes: ${(b.notes ?? '').replace(/\n/g, ' / ')}`);
}
print('');

const deletedCustomers = migration.sourceRows ? migration.sourceRows.customers - target.customers.countDocuments({ createdDate: { $lte: since } }) : 0;
if (deletedCustomers > 0)
  print(`Note: ${deletedCustomers} customer(s) that came from SQL Server have since been deleted in MongoDB.`);
if (customers.length === 0 && bookings.length === 0)
  print('Nothing was created or changed after the migration: SQL Server can be used again as it is.');
