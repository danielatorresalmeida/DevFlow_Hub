FROM eclipse-temurin:21-jdk AS build
WORKDIR /src
COPY backend/ ./
RUN chmod +x mvnw && ./mvnw --batch-mode -DskipTests package

FROM eclipse-temurin:21-jre
RUN groupadd -g 10001 devflow && useradd -u 10001 -g devflow -M -s /usr/sbin/nologin devflow
WORKDIR /app
COPY --from=build /src/target/devflow-hub.jar /app/devflow-hub.jar
USER 10001:10001
ENTRYPOINT ["java","-XX:MaxRAMPercentage=55","-XX:ActiveProcessorCount=2","-Djava.io.tmpdir=/tmp","-jar","/app/devflow-hub.jar"]
