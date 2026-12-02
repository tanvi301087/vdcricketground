namespace PartyPlotBooking.Migrator;

/// <summary>Writes every message to the console and to migration-&lt;timestamp&gt;.log. Never logs passwords.</summary>
public sealed class MigrationLog : IDisposable
{
    private readonly StreamWriter _file;

    public MigrationLog(string directory)
    {
        Directory.CreateDirectory(directory);
        FilePath = Path.Combine(directory, $"migration-{DateTime.Now:yyyyMMdd-HHmmss}.log");
        _file = new StreamWriter(FilePath, append: false) { AutoFlush = true };
    }

    public string FilePath { get; }
    public int Errors { get; private set; }
    public int Warnings { get; private set; }

    public void Info(string message) => Write("INFO ", message, ConsoleColor.Gray);
    public void Ok(string message) => Write("OK   ", message, ConsoleColor.Green);

    public void Warn(string message)
    {
        Warnings++;
        Write("WARN ", message, ConsoleColor.Yellow);
    }

    public void Error(string message)
    {
        Errors++;
        Write("ERROR", message, ConsoleColor.Red);
    }

    public void Section(string title)
    {
        _file.WriteLine();
        Console.WriteLine();
        Write("=====", title, ConsoleColor.Cyan);
    }

    private void Write(string level, string message, ConsoleColor color)
    {
        var line = $"{DateTime.Now:HH:mm:ss} {level} {message}";
        _file.WriteLine(line);
        var previous = Console.ForegroundColor;
        Console.ForegroundColor = color;
        Console.WriteLine(line);
        Console.ForegroundColor = previous;
    }

    public void Dispose() => _file.Dispose();
}
