docker run -d \
  --name pg-sf-loans \
  -e POSTGRES_PASSWORD=Pillsgap0506 \
  -v pgdata:/var/lib/postgresql \
  -p 5432:5432 \
  postgres:18-alpine