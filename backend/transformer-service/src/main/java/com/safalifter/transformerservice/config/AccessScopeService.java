package com.safalifter.transformerservice.config;

import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.stream.Collectors;

@Service
public class AccessScopeService {

    public boolean isSupplierScoped() {
        return getCurrentSupplierCode() != null;
    }

    public String getCurrentSupplierCode() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        if (principal == null || principal.getSupplierCode() == null || principal.getSupplierCode().isBlank()) {
            return null;
        }
        return principal.getSupplierCode();
    }

    public String getCurrentSupplierName() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        if (principal == null || principal.getSupplierName() == null || principal.getSupplierName().isBlank()) {
            return null;
        }
        return principal.getSupplierName();
    }

    public String getCurrentUserType() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        return principal != null ? principal.getUserType() : null;
    }

    public String getCurrentUserEmail() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        return principal != null ? principal.getEmail() : null;
    }

    /** The depot set on the user record (only for depot-level users; region/district users have none). */
    public Long getCurrentDepotId() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        return principal != null ? principal.getDepotId() : null;
    }

    public Long getCurrentRegionId() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        return principal != null ? principal.getRegionId() : null;
    }

    public Long getCurrentDistrictId() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        return principal != null ? principal.getDistrictId() : null;
    }

    /** NATIONAL, REGION, DISTRICT or DEPOT. */
    public String getScopeLevel() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        if (principal == null) return "NATIONAL";
        if (principal.getScopeLevel() != null && !principal.getScopeLevel().isBlank()) return principal.getScopeLevel();
        return principal.getDepotId() != null ? "DEPOT" : "NATIONAL";
    }

    /**
     * Depots the caller may see, or null for national users (no area limit).
     * Depot user: their depot. District user: every depot in the district. Region user: every depot in the region.
     * An area user whose area has no depots gets an empty list (sees nothing), never "everything".
     */
    public List<Long> getScopeDepotIds() {
        AuthenticatedUserPrincipal principal = getCurrentPrincipal();
        if (principal == null) return null;
        if (principal.getScopeDepotIds() != null) return principal.getScopeDepotIds();
        if (principal.getDepotId() != null) return List.of(principal.getDepotId());   // older auth-service build
        if (principal.getDistrictId() != null || principal.getRegionId() != null) return List.of();
        return null;
    }

    /** True when the caller is limited to a region, district or depot. */
    public boolean isDepotScoped() {
        return getScopeDepotIds() != null;
    }

    /** Whether a record in this depot is visible. Records with no depot are only visible to national users. */
    public boolean canSeeDepot(Long depotId) {
        List<Long> ids = getScopeDepotIds();
        return ids == null || (depotId != null && ids.contains(depotId));
    }

    /** Value to bind to an {@code IN (:param)} list; never empty, so an empty area matches nothing instead of failing. */
    public List<Long> scopeDepotParam() {
        List<Long> ids = getScopeDepotIds();
        return ids == null || ids.isEmpty() ? List.of(-1L) : ids;
    }

    /**
     * SQL condition limiting {@code column} to the caller's depots (binds {@code :scopeDepots}), or null for national users.
     */
    public String depotCondition(String column, MapSqlParameterSource params) {
        if (!isDepotScoped()) return null;
        params.addValue("scopeDepots", scopeDepotParam());
        return column + " IN (:scopeDepots)";
    }

    /**
     * Fine-grained permission check (tick-box permissions from Roles admin, e.g. "response.dispatch").
     * Administrators always pass. If the auth-service did not send a permission list (older
     * auth-service build), internal users fall back to allowed so nothing locks up mid-deploy.
     */
    public boolean hasPermission(String permission) {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null) {
            return false;
        }
        boolean permissionsKnown = false;
        for (var authority : authentication.getAuthorities()) {
            String name = authority.getAuthority();
            if ("ROLE_ADMIN".equals(name) || name.equals(permission)) {
                return true;
            }
            if (PERMISSIONS_LOADED.equals(name)) {
                permissionsKnown = true;
            }
        }
        return !permissionsKnown && !isSupplierScoped();
    }

    /** Marker authority added when the access profile carried an explicit permission list. */
    public static final String PERMISSIONS_LOADED = "PERMISSIONS_LOADED";

    /** Cache key for data that depends only on what the caller may see (partner and depot scope). */
    public String scopeKey() {
        String supplier = getCurrentSupplierCode();
        List<Long> depots = getScopeDepotIds();
        String area = depots == null ? "*" : depots.stream().sorted().map(String::valueOf).collect(Collectors.joining(","));
        return (supplier == null ? "*" : supplier.toLowerCase()) + "|" + area;
    }

    private AuthenticatedUserPrincipal getCurrentPrincipal() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null) {
            return null;
        }
        Object principal = authentication.getPrincipal();
        if (principal instanceof AuthenticatedUserPrincipal authenticatedUserPrincipal) {
            return authenticatedUserPrincipal;
        }
        return null;
    }
}
