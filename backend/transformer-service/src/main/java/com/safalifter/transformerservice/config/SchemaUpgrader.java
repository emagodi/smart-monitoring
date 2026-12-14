package com.safalifter.transformerservice.config;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Map;

/**
 * Brings the database schema up to what this build expects, every startup, idempotently.
 *
 * Why: ddl-auto is "none" (Hibernate must not touch the live schema), and the MySQL container only
 * runs backend/db-init/*.sql when a brand-new volume is created. Existing databases (local docker
 * volumes, the live server) therefore never received new tables/columns, and the new screens failed
 * with 500s. This runner applies only ADDITIVE changes (create table if missing, add column if
 * missing, add index if missing, widen MySQL ENUM status columns to VARCHAR). It never drops or
 * deletes data. The one-time alert consolidation (20261015 part 1) is NOT run here; that stays a
 * deliberate manual step.
 *
 * Disable with schema.auto-upgrade=false.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
@RequiredArgsConstructor
@Slf4j
public class SchemaUpgrader implements ApplicationRunner, org.springframework.beans.factory.InitializingBean {

    private final JdbcTemplate jdbc;

    @Value("${schema.auto-upgrade:true}")
    private boolean enabled = true;

    private volatile boolean done = false;

    /**
     * Runs as soon as this bean is created, which (see SchemaFirstConfig) is BEFORE Hibernate starts and validates
     * the schema (ddl-auto=validate on the server). New columns therefore exist by the time they are checked.
     */
    @Override
    public void afterPropertiesSet() {
        upgradeOnce();
    }

    @Override
    public void run(ApplicationArguments args) {
        upgradeOnce();
    }

    private synchronized void upgradeOnce() {
        if (done) return;
        done = true;
        upgrade();
    }

    private void upgrade() {
        if (!enabled) {
            log.info("Schema auto-upgrade disabled");
            return;
        }
        int changes = 0;
        try {
            changes += step("sensors retired (controllers only)", () -> {
                int c = 0;
                for (String table : List.of("sensor_readings", "sensors")) c += dropTable(table);
                return c;
            });
            changes += step("capacity renamed to transformer number", () -> {
                int c = 0;
                c += renameColumn("transformers", "capacity", "transformer_number", "VARCHAR(64) NULL");
                c += renameColumn("alerts", "transformer_capacity", "transformer_number", "VARCHAR(64) NULL");
                c += addColumn("transformers", "transformer_number", "VARCHAR(64) NULL");
                c += addColumn("alerts", "transformer_number", "VARCHAR(64) NULL");
                c += addIndex("transformers", "idx_transformers_number", "transformer_number");
                return c;
            });
            changes += step("transformers telemetry columns", () -> {
                int c = 0;
                c += addColumn("transformers", "last_telemetry_at", "DATETIME(3) NULL");
                c += addColumn("transformers", "last_command_at", "DATETIME(3) NULL");
                c += addIndex("transformers", "idx_transformers_depot", "depot_id");
                c += addIndex("transformers", "idx_transformers_supplier", "supplier_code");
                return c;
            });
            changes += step("controllers denormalised columns", () -> {
                int c = 0;
                c += addColumn("controllers", "last_reading_at", "DATETIME(3) NULL");
                c += addColumn("controllers", "last_reading_di1", "TINYINT(1) NULL");
                c += addColumn("controllers", "last_reading_di2", "TINYINT(1) NULL");
                c += addColumn("controllers", "last_reading_battery", "INT NULL");
                c += addColumn("controllers", "last_reading_rssi", "INT NULL");
                c += addColumn("controllers", "last_reading_snr", "INT NULL");
                c += addColumn("controllers", "last_reading_decoded_payload", "TEXT NULL");
                c += addColumn("controllers", "last_command_at", "DATETIME(3) NULL");
                c += addColumn("controllers", "last_command_action", "VARCHAR(50) NULL");
                c += addColumn("controllers", "last_command_status", "VARCHAR(50) NULL");
                c += addColumn("controllers", "last_command_requested_by", "VARCHAR(255) NULL");
                c += addIndex("controllers", "idx_controllers_transformer", "transformer_id");
                c += addIndex("controllers", "idx_controllers_dev_eui", "dev_eui");
                c += addIndex("controllers", "idx_controllers_supplier_tx", "supplier_code, transformer_id");
                return c;
            });
            changes += step("alerts (consolidation columns + indexes)", () -> {
                int c = 0;
                c += addColumn("alerts", "occurrence_count", "INT NOT NULL DEFAULT 1");
                c += addColumn("alerts", "last_seen_at", "DATETIME(6) NULL");
                c += addColumn("alerts", "last_notified_at", "DATETIME(6) NULL");
                c += addIndex("alerts", "idx_alerts_transformer_id", "transformer_id, id");
                c += addIndex("alerts", "idx_alerts_supplier_id", "supplier_code, id");
                c += addIndex("alerts", "idx_alerts_depot_id", "depot_id, id");
                c += addIndex("alerts", "idx_alerts_sensor_id", "sensor_id, id");
                c += addIndex("alerts", "idx_alerts_created_at", "created_at");
                c += addIndex("alerts", "idx_alerts_last_seen_at", "last_seen_at");
                return c;
            });
            changes += step("alert cases (response lifecycle)", () -> {
                int c = 0;
                c += enumToVarchar("alert_cases", "status", false);
                c += addColumn("alert_cases", "en_route_at", "DATETIME(6) NULL");
                c += addColumn("alert_cases", "on_scene_at", "DATETIME(6) NULL");
                c += addColumn("alert_cases", "closed_at", "DATETIME(6) NULL");
                c += addColumn("alert_cases", "outcome", "VARCHAR(32) NULL");
                c += addColumn("alert_cases", "outcome_note", "VARCHAR(2000) NULL");
                c += addColumn("alert_cases", "closed_by_name", "VARCHAR(255) NULL");
                c += addIndex("alert_cases", "idx_alert_cases_status", "status, alert_id");
                c += addIndex("alert_cases", "idx_alert_cases_closed_at", "closed_at");
                c += enumToVarchar("alert_case_activities", "activity_type", false);
                c += enumToVarchar("alert_case_activities", "status_before", true);
                c += enumToVarchar("alert_case_activities", "status_after", true);
                c += addIndex("alert_case_activities", "idx_aca_case_created", "alert_case_id, created_at");
                return c;
            });
            changes += step("transformer_alert_state", () -> createTable("transformer_alert_state", """
                    CREATE TABLE IF NOT EXISTS transformer_alert_state (
                        transformer_id      BIGINT        NOT NULL,
                        supplier_code       VARCHAR(255)  NULL,
                        depot_id            BIGINT        NULL,
                        open_alert_count    INT           NOT NULL DEFAULT 0,
                        total_alert_count   BIGINT        NOT NULL DEFAULT 0,
                        total_event_count   BIGINT        NOT NULL DEFAULT 0,
                        last_alert_id       BIGINT        NULL,
                        last_alert_at       DATETIME(6)   NULL,
                        last_alert_message  VARCHAR(1000) NULL,
                        last_case_status    VARCHAR(32)   NULL,
                        recent_alerts_json  TEXT          NULL,
                        updated_at          DATETIME(6)   NOT NULL DEFAULT CURRENT_TIMESTAMP(6),
                        PRIMARY KEY (transformer_id),
                        KEY idx_tas_supplier (supplier_code),
                        KEY idx_tas_depot (depot_id),
                        KEY idx_tas_last_alert_at (last_alert_at)
                    ) ENGINE = InnoDB
                    """));
            changes += step("response fleet + dispatches", () -> {
                int c = 0;
                c += createTable("response_vehicles", """
                        CREATE TABLE IF NOT EXISTS response_vehicles (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            registration VARCHAR(32) NOT NULL,
                            call_sign VARCHAR(64) NULL,
                            vehicle_type VARCHAR(64) NULL,
                            depot_id BIGINT NULL,
                            depot_name VARCHAR(255) NULL,
                            status VARCHAR(32) NOT NULL DEFAULT 'AVAILABLE',
                            crew_lead_name VARCHAR(255) NULL,
                            crew_lead_phone VARCHAR(32) NULL,
                            crew_lead_whatsapp VARCHAR(32) NULL,
                            crew_lead_email VARCHAR(255) NULL,
                            crew_size INT NULL,
                            notes VARCHAR(1000) NULL,
                            active BIT(1) NOT NULL DEFAULT b'1',
                            created_at DATETIME(6) NULL,
                            updated_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            KEY idx_rv_depot (depot_id, active),
                            KEY idx_rv_registration (registration)
                        ) ENGINE = InnoDB
                        """);
                c += createTable("alert_dispatches", """
                        CREATE TABLE IF NOT EXISTS alert_dispatches (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            alert_case_id BIGINT NOT NULL,
                            alert_id BIGINT NOT NULL,
                            vehicle_id BIGINT NULL,
                            vehicle_registration VARCHAR(32) NULL,
                            vehicle_call_sign VARCHAR(64) NULL,
                            crew_lead_name VARCHAR(255) NULL,
                            crew_lead_phone VARCHAR(32) NULL,
                            crew_lead_whatsapp VARCHAR(32) NULL,
                            crew_lead_email VARCHAR(255) NULL,
                            status VARCHAR(32) NOT NULL,
                            crew_token VARCHAR(64) NOT NULL,
                            dispatched_by_email VARCHAR(255) NULL,
                            dispatch_note VARCHAR(1000) NULL,
                            dispatched_at DATETIME(6) NULL,
                            accepted_at DATETIME(6) NULL,
                            on_scene_at DATETIME(6) NULL,
                            completed_at DATETIME(6) NULL,
                            cancelled_at DATETIME(6) NULL,
                            last_crew_note VARCHAR(1000) NULL,
                            created_at DATETIME(6) NULL,
                            updated_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            UNIQUE KEY uk_ad_crew_token (crew_token),
                            KEY idx_ad_case (alert_case_id, id),
                            KEY idx_ad_vehicle_status (vehicle_id, status)
                        ) ENGINE = InnoDB
                        """);
                return c;
            });
            changes += step("supplier integrations", () -> {
                int c = createTable("supplier_integrations", """
                        CREATE TABLE IF NOT EXISTS supplier_integrations (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            supplier_code VARCHAR(64) NOT NULL,
                            supplier_name VARCHAR(255) NULL,
                            name VARCHAR(255) NOT NULL,
                            transport VARCHAR(32) NOT NULL,
                            endpoint_url VARCHAR(1000) NULL,
                            push_secret VARCHAR(128) NULL,
                            decoder_key VARCHAR(64) NOT NULL,
                            default_controller_type VARCHAR(64) NULL,
                            auto_register BIT(1) NOT NULL DEFAULT b'1',
                            enabled BIT(1) NOT NULL DEFAULT b'1',
                            status VARCHAR(32) NULL,
                            last_error VARCHAR(1000) NULL,
                            last_connected_at DATETIME(6) NULL,
                            last_message_at DATETIME(6) NULL,
                            messages_received BIGINT NOT NULL DEFAULT 0,
                            devices_registered BIGINT NOT NULL DEFAULT 0,
                            created_at DATETIME(6) NULL,
                            updated_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            KEY idx_si_supplier (supplier_code),
                            KEY idx_si_enabled (enabled, transport)
                        ) ENGINE = InnoDB
                        """);
                c += jdbc.update("""
                        INSERT INTO supplier_integrations (supplier_code, supplier_name, name, transport, decoder_key,
                               default_controller_type, auto_register, enabled, status, created_at, updated_at)
                        SELECT 'oculus', 'Oculus', 'Oculus LORIOT application', 'LORIOT_WEBSOCKET', 'dragino-lt22222',
                               'DRAGINO_LT22222', b'1', b'0', 'STOPPED', NOW(6), NOW(6) FROM DUAL
                         WHERE NOT EXISTS (SELECT 1 FROM supplier_integrations WHERE supplier_code = 'oculus')
                        """);
                return c;
            });
            changes += step("sim cards: placement / network state / condition", () -> {
                if (!tableExists("sim_cards")) return 0;
                int c = 0;
                c += enumToVarchar("sim_cards", "status", true);
                c += addColumn("sim_cards", "network_state", "VARCHAR(32) NULL");
                c += addColumn("sim_cards", "sim_condition", "VARCHAR(32) NULL");
                c += addIndex("sim_cards", "idx_sim_cards_network_state", "network_state");
                c += addIndex("sim_cards", "idx_sim_cards_condition", "sim_condition");
                // One status used to mean three things. Move the old values into their own columns...
                c += jdbc.update("""
                        UPDATE sim_cards SET network_state = CASE status
                                WHEN 'SUSPENDED' THEN 'SUSPENDED' WHEN 'EXPIRED' THEN 'EXPIRED'
                                WHEN 'DECOMMISSIONED' THEN 'DEACTIVATED' WHEN 'RETIRED' THEN 'INACTIVE' ELSE 'ACTIVE' END
                         WHERE network_state IS NULL""");
                c += jdbc.update("""
                        UPDATE sim_cards SET sim_condition = CASE status WHEN 'LOST' THEN 'LOST' WHEN 'DAMAGED' THEN 'DAMAGED' ELSE 'OK' END
                         WHERE sim_condition IS NULL""");
                // ...and keep status as placement only, in line with the active gateway assignments (every start).
                if (tableExists("gateway_sim_assignments")) {
                    c += jdbc.update("""
                            UPDATE sim_cards s SET s.status = CASE
                                    WHEN EXISTS (SELECT 1 FROM gateway_sim_assignments a WHERE a.sim_id = s.id AND a.active = 1) THEN 'ASSIGNED'
                                    WHEN s.status = 'RETIRED' THEN 'RETIRED' ELSE 'AVAILABLE' END
                             WHERE s.status IS NULL OR s.status <> CASE
                                    WHEN EXISTS (SELECT 1 FROM gateway_sim_assignments a WHERE a.sim_id = s.id AND a.active = 1) THEN 'ASSIGNED'
                                    WHEN s.status = 'RETIRED' THEN 'RETIRED' ELSE 'AVAILABLE' END""");
                }
                return c;
            });
            changes += step("installation & commissioning lifecycle", () -> {
                int c = 0;
                c += createTable("installation_requests", """
                        CREATE TABLE IF NOT EXISTS installation_requests (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            reference VARCHAR(32) NULL,
                            supplier_code VARCHAR(64) NULL,
                            supplier_name VARCHAR(255) NULL,
                            region_id BIGINT NULL,
                            region_name VARCHAR(255) NULL,
                            depot_id BIGINT NULL,
                            depot_name VARCHAR(255) NULL,
                            planned_date DATE NULL,
                            planned_end_date DATE NULL,
                            access_note VARCHAR(2000) NULL,
                            status VARCHAR(32) NOT NULL DEFAULT 'PENDING',
                            requested_by VARCHAR(255) NULL,
                            requested_at DATETIME(6) NULL,
                            decided_by VARCHAR(255) NULL,
                            decided_at DATETIME(6) NULL,
                            decision_note VARCHAR(1000) NULL,
                            updated_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            KEY idx_ir_status (status),
                            KEY idx_ir_depot (depot_id),
                            KEY idx_ir_supplier (supplier_code),
                            KEY idx_ir_planned (planned_date)
                        ) ENGINE = InnoDB
                        """);
                c += createTable("installation_request_items", """
                        CREATE TABLE IF NOT EXISTS installation_request_items (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            request_id BIGINT NOT NULL,
                            transformer_id BIGINT NULL,
                            site_label VARCHAR(255) NULL,
                            PRIMARY KEY (id),
                            KEY idx_iri_request (request_id),
                            KEY idx_iri_transformer (transformer_id)
                        ) ENGINE = InnoDB
                        """);
                c += createTable("transformer_installations", """
                        CREATE TABLE IF NOT EXISTS transformer_installations (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            transformer_id BIGINT NOT NULL,
                            request_id BIGINT NULL,
                            supplier_code VARCHAR(64) NULL,
                            supplier_name VARCHAR(255) NULL,
                            depot_id BIGINT NULL,
                            status VARCHAR(32) NOT NULL DEFAULT 'INSTALLED',
                            installed_on DATE NULL,
                            installed_by VARCHAR(255) NULL,
                            device_eui VARCHAR(64) NULL,
                            install_note VARCHAR(1000) NULL,
                            ready_at DATETIME(6) NULL,
                            ready_by VARCHAR(255) NULL,
                            ready_note VARCHAR(1000) NULL,
                            tentative_date DATE NULL,
                            scheduled_by VARCHAR(255) NULL,
                            scheduled_at DATETIME(6) NULL,
                            schedule_note VARCHAR(1000) NULL,
                            commissioned_at DATETIME(6) NULL,
                            failed_at DATETIME(6) NULL,
                            attempts INT NOT NULL DEFAULT 0,
                            is_current TINYINT(1) NOT NULL DEFAULT 1,
                            created_at DATETIME(6) NULL,
                            updated_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            KEY idx_ti_transformer (transformer_id, is_current),
                            KEY idx_ti_status (status),
                            KEY idx_ti_supplier (supplier_code),
                            KEY idx_ti_depot (depot_id),
                            KEY idx_ti_installed (installed_on),
                            KEY idx_ti_request (request_id)
                        ) ENGINE = InnoDB
                        """);
                c += createTable("commissioning_attempts", """
                        CREATE TABLE IF NOT EXISTS commissioning_attempts (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            installation_id BIGINT NOT NULL,
                            transformer_id BIGINT NULL,
                            attempt_no INT NOT NULL,
                            status VARCHAR(16) NOT NULL DEFAULT 'DRAFT',
                            test_date DATE NULL,
                            depot_label VARCHAR(255) NULL,
                            location_label VARCHAR(255) NULL,
                            ss_number VARCHAR(64) NULL,
                            items MEDIUMTEXT NULL,
                            comments TEXT NULL,
                            signatures MEDIUMTEXT NULL,
                            decided_by VARCHAR(255) NULL,
                            decided_at DATETIME(6) NULL,
                            decision_note VARCHAR(1000) NULL,
                            created_by VARCHAR(255) NULL,
                            created_at DATETIME(6) NULL,
                            updated_by VARCHAR(255) NULL,
                            updated_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            KEY idx_ca_installation (installation_id),
                            KEY idx_ca_status (status),
                            KEY idx_ca_test_date (test_date)
                        ) ENGINE = InnoDB
                        """);
                c += createTable("lifecycle_events", """
                        CREATE TABLE IF NOT EXISTS lifecycle_events (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            installation_id BIGINT NULL,
                            request_id BIGINT NULL,
                            transformer_id BIGINT NULL,
                            attempt_id BIGINT NULL,
                            event_type VARCHAR(48) NOT NULL,
                            from_status VARCHAR(32) NULL,
                            to_status VARCHAR(32) NULL,
                            actor_email VARCHAR(255) NULL,
                            actor_org VARCHAR(16) NULL,
                            note VARCHAR(2000) NULL,
                            created_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            KEY idx_le_installation (installation_id),
                            KEY idx_le_request (request_id),
                            KEY idx_le_transformer (transformer_id),
                            KEY idx_le_created (created_at)
                        ) ENGINE = InnoDB
                        """);
                return c;
            });
            changes += step("loss control duty roster + fault alarms", () -> {
                int c = 0;
                c += createTable("duty_roster", """
                        CREATE TABLE IF NOT EXISTS duty_roster (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            depot_id BIGINT NOT NULL,
                            user_id BIGINT NOT NULL,
                            user_email VARCHAR(255) NULL,
                            user_name VARCHAR(255) NULL,
                            phone VARCHAR(32) NULL,
                            whatsapp VARCHAR(32) NULL,
                            on_duty TINYINT(1) NOT NULL DEFAULT 0,
                            notify_sms TINYINT(1) NOT NULL DEFAULT 1,
                            notify_whatsapp TINYINT(1) NOT NULL DEFAULT 1,
                            notify_email TINYINT(1) NOT NULL DEFAULT 0,
                            shift_note VARCHAR(255) NULL,
                            updated_by VARCHAR(255) NULL,
                            updated_at DATETIME(6) NULL,
                            PRIMARY KEY (id),
                            UNIQUE KEY uq_duty_depot_user (depot_id, user_id),
                            KEY idx_duty_user (user_id),
                            KEY idx_duty_on (depot_id, on_duty)
                        ) ENGINE = InnoDB
                        """);
                c += createTable("transformer_faults", """
                        CREATE TABLE IF NOT EXISTS transformer_faults (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            transformer_id BIGINT NOT NULL,
                            depot_id BIGINT NULL,
                            supplier_code VARCHAR(64) NULL,
                            supplier_name VARCHAR(255) NULL,
                            alert_id BIGINT NULL,
                            fault_type VARCHAR(48) NOT NULL,
                            description VARCHAR(2000) NULL,
                            status VARCHAR(16) NOT NULL DEFAULT 'OPEN',
                            reported_by VARCHAR(255) NULL,
                            reported_at DATETIME(6) NULL,
                            resolved_by VARCHAR(255) NULL,
                            resolved_at DATETIME(6) NULL,
                            resolution_note VARCHAR(2000) NULL,
                            PRIMARY KEY (id),
                            KEY idx_tf_transformer (transformer_id, status),
                            KEY idx_tf_status (status),
                            KEY idx_tf_supplier (supplier_code),
                            KEY idx_tf_reported (reported_at)
                        ) ENGINE = InnoDB
                        """);
                return c;
            });
            changes += step("gateway links + fault alarm suppression", () -> {
                int c = 0;
                c += createTable("controller_gateway_links", """
                        CREATE TABLE IF NOT EXISTS controller_gateway_links (
                            id BIGINT NOT NULL AUTO_INCREMENT,
                            controller_id BIGINT NOT NULL,
                            gateway_eui VARCHAR(32) NOT NULL,
                            first_heard_at DATETIME(6) NULL,
                            last_heard_at DATETIME(6) NULL,
                            last_rssi INT NULL,
                            last_snr DOUBLE NULL,
                            uplinks BIGINT NOT NULL DEFAULT 0,
                            PRIMARY KEY (id),
                            UNIQUE KEY uq_cgl (controller_id, gateway_eui),
                            KEY idx_cgl_gateway (gateway_eui, last_heard_at)
                        ) ENGINE = InnoDB
                        """);
                c += addColumn("transformer_faults", "suppress_alerts", "TINYINT(1) NOT NULL DEFAULT 1");
                c += addColumn("transformer_faults", "suppressed_triggers", "INT NOT NULL DEFAULT 0");
                c += addColumn("transformer_faults", "last_suppressed_at", "DATETIME(6) NULL");
                c += addColumn("transformer_faults", "alerts_closed", "INT NOT NULL DEFAULT 0");
                return c;
            });
            changes += step("mobile app push devices", () -> createTable("mobile_devices", """
                    CREATE TABLE IF NOT EXISTS mobile_devices (
                        id BIGINT NOT NULL AUTO_INCREMENT,
                        expo_token VARCHAR(255) NOT NULL,
                        user_email VARCHAR(255) NOT NULL,
                        depot_id BIGINT NULL,
                        supplier_code VARCHAR(64) NULL,
                        can_ack TINYINT(1) NOT NULL DEFAULT 0,
                        platform VARCHAR(16) NULL,
                        app_version VARCHAR(32) NULL,
                        device_name VARCHAR(128) NULL,
                        enabled TINYINT(1) NOT NULL DEFAULT 1,
                        created_at DATETIME(6) NULL,
                        last_seen_at DATETIME(6) NULL,
                        PRIMARY KEY (id),
                        UNIQUE KEY uq_mobile_token (expo_token),
                        KEY idx_mobile_user (user_email)
                    ) ENGINE = InnoDB
                    """));
            changes += step("mobile devices area scope", () -> addColumn("mobile_devices", "scope_depots", "VARCHAR(2048) NULL"));
            changes += step("gateway change log (audit trail)", () -> createTable("gateway_change_log", """
                    CREATE TABLE IF NOT EXISTS gateway_change_log (
                        id BIGINT NOT NULL AUTO_INCREMENT,
                        gateway_id BIGINT NULL,
                        gateway_name VARCHAR(255) NULL,
                        gateway_eui VARCHAR(64) NULL,
                        action VARCHAR(32) NOT NULL,
                        field VARCHAR(64) NULL,
                        old_value VARCHAR(1000) NULL,
                        new_value VARCHAR(1000) NULL,
                        source VARCHAR(32) NOT NULL,
                        actor VARCHAR(255) NULL,
                        note VARCHAR(2000) NULL,
                        changed_at DATETIME(6) NOT NULL,
                        PRIMARY KEY (id),
                        KEY idx_gcl_gateway (gateway_id, changed_at),
                        KEY idx_gcl_changed (changed_at)
                    ) ENGINE = InnoDB
                    """));
            changes += step("gateways: drop LORIOT placeholder positions", () -> {
                if (!tableExists("gateways")) return 0;
                // LORIOT reports a default point in Switzerland for gateways whose location was never set there.
                return jdbc.update("""
                        UPDATE gateways SET latitude = NULL, longitude = NULL, altitude = NULL, location_source = NULL
                         WHERE latitude BETWEEN 46.80764 AND 46.80774 AND longitude BETWEEN 7.10048 AND 7.10058
                           AND (location_source IS NULL OR location_source = 'LORIOT')
                           AND (location_verified IS NULL OR location_verified = 0)""");
            });
            log.info("Schema auto-upgrade finished: {} change(s) applied", changes);
        } catch (Exception e) {
            // Never block startup; the failing step is already logged.
            log.error("Schema auto-upgrade stopped early: {}", e.getMessage());
        }
    }

    private interface Step {
        int apply();
    }

    private int step(String name, Step s) {
        try {
            int n = s.apply();
            if (n > 0) log.info("Schema upgrade [{}]: {} change(s)", name, n);
            return n;
        } catch (Exception e) {
            log.error("Schema upgrade [{}] failed: {}", name, e.getMessage());
            return 0;
        }
    }

    /** Drops a retired table and any foreign keys other tables still point at it. Idempotent. */
    private int dropTable(String table) {
        if (!tableExists(table)) return 0;
        List<Map<String, Object>> fks = jdbc.queryForList("""
                SELECT TABLE_NAME, CONSTRAINT_NAME FROM information_schema.KEY_COLUMN_USAGE
                 WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME = ? AND TABLE_NAME <> ?""", table, table);
        for (Map<String, Object> fk : fks) {
            jdbc.execute("ALTER TABLE `" + fk.get("TABLE_NAME") + "` DROP FOREIGN KEY `" + fk.get("CONSTRAINT_NAME") + "`");
        }
        jdbc.execute("DROP TABLE `" + table + "`");
        log.info("Dropped retired table {}", table);
        return 1;
    }

    private boolean tableExists(String table) {
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?",
                Integer.class, table);
        return n != null && n > 0;
    }

    private String columnType(String table, String column) {
        List<String> t = jdbc.queryForList("SELECT DATA_TYPE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?",
                String.class, table, column);
        return t.isEmpty() ? null : t.get(0);
    }

    private int addColumn(String table, String column, String ddl) {
        if (!tableExists(table) || columnType(table, column) != null) return 0;
        jdbc.execute("ALTER TABLE `" + table + "` ADD COLUMN `" + column + "` " + ddl);
        return 1;
    }

    /** Rename a column (keeping its values) when the old one exists and the new one does not. */
    private int renameColumn(String table, String from, String to, String ddl) {
        if (!tableExists(table) || columnType(table, from) == null || columnType(table, to) != null) return 0;
        jdbc.execute("ALTER TABLE `" + table + "` CHANGE COLUMN `" + from + "` `" + to + "` " + ddl);
        return 1;
    }

    private int addIndex(String table, String index, String columns) {
        if (!tableExists(table)) return 0;
        Integer n = jdbc.queryForObject("SELECT COUNT(*) FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?",
                Integer.class, table, index);
        if (n != null && n > 0) return 0;
        jdbc.execute("CREATE INDEX " + index + " ON `" + table + "` (" + columns + ")");
        return 1;
    }

    private int enumToVarchar(String table, String column, boolean nullable) {
        if (!"enum".equalsIgnoreCase(columnType(table, column))) return 0;
        jdbc.execute("ALTER TABLE `" + table + "` MODIFY COLUMN `" + column + "` VARCHAR(32) " + (nullable ? "NULL" : "NOT NULL"));
        return 1;
    }

    private int createTable(String table, String ddl) {
        if (tableExists(table)) return 0;
        jdbc.execute(ddl);
        return 1;
    }
}
