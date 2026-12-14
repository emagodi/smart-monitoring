package com.safalifter.authservice.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import com.safalifter.authservice.entities.Depot;

import java.util.List;
import java.util.Optional;

public interface DepotRepository extends JpaRepository<Depot, Long> {
    List<Depot> findByDistrictId(Long districtId);
    Optional<Depot> findByDistrictIdAndName(Long districtId, String name);

    @Query("SELECT d.id FROM Depot d WHERE d.district.id = :districtId")
    List<Long> findIdsByDistrictId(@Param("districtId") Long districtId);

    @Query("SELECT d.id FROM Depot d WHERE d.district.region.id = :regionId")
    List<Long> findIdsByRegionId(@Param("regionId") Long regionId);
}