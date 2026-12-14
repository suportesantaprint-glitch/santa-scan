-- Execute como administrador PostgreSQL; defina a senha pelo pgAdmin ou pelo comando psql: \password santa_scan
-- Não há senha padrão nesta entrega.
CREATE ROLE santa_scan LOGIN;
CREATE DATABASE santa_scan OWNER santa_scan;
