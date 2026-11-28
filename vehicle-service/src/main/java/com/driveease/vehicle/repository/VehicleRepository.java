package com.driveease.vehicle.repository;

import com.driveease.vehicle.entity.Vehicle;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.List;
import java.util.Optional;

public interface VehicleRepository extends JpaRepository<Vehicle, String> {
    List<Vehicle> findAllByOrderByIdAsc();
    Optional<Vehicle> findByLicensePlateIgnoreCase(String licensePlate);
}

