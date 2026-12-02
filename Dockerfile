# Party Plot Booking: .NET 8 API (MongoDB) + React build, in one container.
# Used for hosting on Render (or any Docker host). See docs/MONGODB_DEPLOYMENT.md §5.
# Required setting at run time: ConnectionStrings__MongoDb (never put it in this file).

# 1) React app → /src/wwwroot
FROM node:22-alpine AS web
WORKDIR /src/ClientApp
COPY ClientApp/package.json ClientApp/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY ClientApp/ ./
RUN npm run build

# 2) .NET app
FROM mcr.microsoft.com/dotnet/sdk:8.0 AS api
WORKDIR /src
COPY PartyPlotBooking.csproj ./
RUN dotnet restore PartyPlotBooking.csproj
COPY . ./
COPY --from=web /src/wwwroot ./wwwroot
RUN dotnet publish PartyPlotBooking.csproj -c Release -o /app -p:SkipReactBuild=true --no-restore

# 3) Runtime
FROM mcr.microsoft.com/dotnet/aspnet:8.0
WORKDIR /app
COPY --from=api /app ./
# Booking times are stored as entered and "today" comes from the server clock: use India time.
ENV TZ=Asia/Kolkata \
    ASPNETCORE_ENVIRONMENT=Production \
    # The host's proxy terminates HTTPS; trust its X-Forwarded-Proto so login cookies are marked Secure.
    ASPNETCORE_FORWARDEDHEADERS_ENABLED=true
# Render (and most hosts) tell the app which port to listen on through $PORT.
CMD ["sh", "-c", "ASPNETCORE_URLS=http://+:${PORT:-8080} exec dotnet PartyPlotBooking.dll"]
