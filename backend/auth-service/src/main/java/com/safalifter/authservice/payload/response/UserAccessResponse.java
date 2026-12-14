package com.safalifter.authservice.payload.response;

import com.safalifter.authservice.enums.Role;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

import java.util.List;

@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class UserAccessResponse {
    private Role role;
    private String userType;
    private Long supplierId;
    private String supplierCode;
    private String supplierName;
    private Long depotId;
    private Long regionId;
    private Long districtId;
    /** NATIONAL, REGION, DISTRICT or DEPOT: the most specific of region / district / depot set on the user. */
    private String scopeLevel;
    /** Depots the user may see (null = national, no limit). Region users get every depot in the region, district users every depot in the district. */
    private List<Long> scopeDepotIds;
    /** Active permission names from all of the user's active roles, e.g. "response.dispatch". */
    private java.util.Set<String> permissions;
}
