using Microsoft.EntityFrameworkCore;
using PartyPlotBooking.Models;

namespace PartyPlotBooking.Data;

public class AppDbContext : DbContext
{
    public AppDbContext(DbContextOptions<AppDbContext> options) : base(options) { }

    public DbSet<AdminUser> AdminUsers => Set<AdminUser>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<Booking> Bookings => Set<Booking>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        // ---------- AdminUsers ----------
        modelBuilder.Entity<AdminUser>(e =>
        {
            e.ToTable("AdminUsers");
            e.HasIndex(a => a.Username).IsUnique();
            e.HasIndex(a => a.Email).IsUnique();
            e.Property(a => a.CreatedDate).HasDefaultValueSql("GETDATE()");
        });

        // ---------- Customers ----------
        modelBuilder.Entity<Customer>(e =>
        {
            e.ToTable("Customers");
            e.HasIndex(c => c.MobileNumber).IsUnique();
            e.HasIndex(c => c.CustomerName);
            e.Property(c => c.CreatedDate).HasDefaultValueSql("GETDATE()");
        });

        // ---------- Bookings ----------
        modelBuilder.Entity<Booking>(e =>
        {
            e.ToTable("Bookings", t =>
            {
                // Database-level safety nets for the business rules.
                t.HasCheckConstraint("CK_Bookings_Time", "[EndDateTime] > [StartDateTime]");
                t.HasCheckConstraint("CK_Bookings_Amounts",
                    "[TotalAmount] >= 0 AND [AdvanceAmount] >= 0 AND [AdvanceAmount] <= [TotalAmount]");
            });

            e.HasIndex(b => b.BookingNumber).IsUnique();
            e.HasIndex(b => new { b.StartDateTime, b.EndDateTime, b.Status });

            e.Property(b => b.Status)
                .HasConversion<string>()
                .HasMaxLength(20);

            e.Property(b => b.CreatedDate).HasDefaultValueSql("GETDATE()");

            // A customer with bookings cannot be deleted.
            e.HasOne(b => b.Customer)
                .WithMany(c => c.Bookings)
                .HasForeignKey(b => b.CustomerId)
                .OnDelete(DeleteBehavior.Restrict);
        });
    }
}
