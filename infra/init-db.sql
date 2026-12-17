-- Rôles et bases de développement. Mots de passe de développement uniquement.
CREATE ROLE equideos_owner LOGIN PASSWORD 'dev_owner';
CREATE ROLE equideos_app LOGIN PASSWORD 'dev_app';
CREATE DATABASE equideos_dev OWNER equideos_owner;
CREATE DATABASE equideos_test OWNER equideos_owner;
\c equideos_dev
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;
\c equideos_test
CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS citext;
