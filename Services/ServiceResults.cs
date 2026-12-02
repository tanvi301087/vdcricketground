namespace PartyPlotBooking.Services;

/// <summary>
/// Validation messages produced by the services, keyed by field name
/// (e.g. "MobileNumber"). An empty key ("") holds form-level messages such as booking conflicts.
/// Controllers copy these into ModelState, so the same messages reach any UI.
/// </summary>
public class ValidationErrors
{
    private readonly Dictionary<string, List<string>> _errors = new();

    public void Add(string field, string message)
    {
        if (!_errors.TryGetValue(field, out var list))
            _errors[field] = list = new List<string>();
        list.Add(message);
    }

    public bool IsValid => _errors.Count == 0;

    public IReadOnlyDictionary<string, List<string>> Items => _errors;
}

public enum ResultStatus
{
    Ok,
    NotFound,
    Invalid,   // validation failed: see Errors
    Conflict   // operation not allowed in the current state: see Message
}

/// <summary>Outcome of a service operation that changes data.</summary>
public class ServiceResult<T>
{
    public ResultStatus Status { get; init; }
    public T? Value { get; init; }
    public ValidationErrors Errors { get; init; } = new();
    public string? Message { get; init; }

    public static ServiceResult<T> Ok(T value, string? message = null) => new() { Status = ResultStatus.Ok, Value = value, Message = message };
    public static ServiceResult<T> NotFound() => new() { Status = ResultStatus.NotFound };
    public static ServiceResult<T> Invalid(ValidationErrors errors) => new() { Status = ResultStatus.Invalid, Errors = errors };
    public static ServiceResult<T> Conflict(string message) => new() { Status = ResultStatus.Conflict, Message = message };
}
