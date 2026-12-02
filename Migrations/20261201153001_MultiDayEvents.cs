using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace PartyPlotBooking.Migrations
{
    /// <summary>
    /// Multi-day events: replaces BookingDate + StartTime + EndTime with StartDateTime + EndDateTime.
    /// Existing bookings are converted (no data is lost).
    /// </summary>
    public partial class MultiDayEvents : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Bookings_BookingDate_Status",
                table: "Bookings");

            migrationBuilder.DropCheckConstraint(
                name: "CK_Bookings_Time",
                table: "Bookings");

            // 1. Add the new columns
            migrationBuilder.AddColumn<DateTime>(
                name: "StartDateTime",
                table: "Bookings",
                type: "datetime2",
                nullable: false,
                defaultValue: new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified));

            migrationBuilder.AddColumn<DateTime>(
                name: "EndDateTime",
                table: "Bookings",
                type: "datetime2",
                nullable: false,
                defaultValue: new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified));

            // 2. Copy existing data: date + time -> date-time
            migrationBuilder.Sql(@"
UPDATE [Bookings] SET
    [StartDateTime] = DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00' AS time), [StartTime]), CAST([BookingDate] AS datetime2)),
    [EndDateTime]   = DATEADD(SECOND, DATEDIFF(SECOND, CAST('00:00' AS time), [EndTime]),   CAST([BookingDate] AS datetime2));");

            // 3. Remove the old columns
            migrationBuilder.DropColumn(name: "BookingDate", table: "Bookings");
            migrationBuilder.DropColumn(name: "StartTime", table: "Bookings");
            migrationBuilder.DropColumn(name: "EndTime", table: "Bookings");

            migrationBuilder.CreateIndex(
                name: "IX_Bookings_StartDateTime_EndDateTime_Status",
                table: "Bookings",
                columns: new[] { "StartDateTime", "EndDateTime", "Status" });

            migrationBuilder.AddCheckConstraint(
                name: "CK_Bookings_Time",
                table: "Bookings",
                sql: "[EndDateTime] > [StartDateTime]");
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropIndex(
                name: "IX_Bookings_StartDateTime_EndDateTime_Status",
                table: "Bookings");

            migrationBuilder.DropCheckConstraint(
                name: "CK_Bookings_Time",
                table: "Bookings");

            migrationBuilder.AddColumn<DateTime>(
                name: "BookingDate",
                table: "Bookings",
                type: "date",
                nullable: false,
                defaultValue: new DateTime(1, 1, 1, 0, 0, 0, 0, DateTimeKind.Unspecified));

            migrationBuilder.AddColumn<TimeSpan>(
                name: "StartTime",
                table: "Bookings",
                type: "time",
                nullable: false,
                defaultValue: new TimeSpan(0, 0, 0, 0, 0));

            migrationBuilder.AddColumn<TimeSpan>(
                name: "EndTime",
                table: "Bookings",
                type: "time",
                nullable: false,
                defaultValue: new TimeSpan(0, 0, 0, 0, 0));

            // Multi-day events keep only their start date when rolled back.
            migrationBuilder.Sql(@"
UPDATE [Bookings] SET
    [BookingDate] = CAST([StartDateTime] AS date),
    [StartTime]   = CAST([StartDateTime] AS time),
    [EndTime]     = CAST([EndDateTime] AS time);");

            migrationBuilder.DropColumn(name: "StartDateTime", table: "Bookings");
            migrationBuilder.DropColumn(name: "EndDateTime", table: "Bookings");

            migrationBuilder.CreateIndex(
                name: "IX_Bookings_BookingDate_Status",
                table: "Bookings",
                columns: new[] { "BookingDate", "Status" });

            // WITH NOCHECK: rolled-back multi-day rows may have EndTime <= StartTime.
            migrationBuilder.Sql(
                "ALTER TABLE [Bookings] WITH NOCHECK ADD CONSTRAINT [CK_Bookings_Time] CHECK ([EndTime] > [StartTime]);");
        }
    }
}
