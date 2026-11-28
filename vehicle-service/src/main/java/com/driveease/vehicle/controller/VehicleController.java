package com.driveease.vehicle.controller;

import com.driveease.vehicle.entity.Vehicle;
import com.driveease.vehicle.repository.VehicleRepository;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.math.BigDecimal;
import java.util.*;

@RestController
@CrossOrigin(origins = "*")
public class VehicleController {

    private final VehicleRepository vehicleRepository;

    public VehicleController(VehicleRepository vehicleRepository) {
        this.vehicleRepository = vehicleRepository;
    }

    private Map<String, Object> toDto(Vehicle v) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", v.getId());
        m.put("ownerId", v.getOwnerId());
        m.put("make", v.getMake());
        m.put("model", v.getModel());
        m.put("year", v.getYear());
        m.put("licensePlate", v.getLicensePlate());
        m.put("registrationNumber", v.getLicensePlate());
        m.put("category", v.getCategory());
        m.put("fuelType", v.getFuelType());
        m.put("fuel", v.getFuelType());
        m.put("dailyRate", v.getDailyRate());
        m.put("ratePerDay", v.getDailyRate());
        m.put("currency", v.getCurrency());
        m.put("status", v.getStatus());
        m.put("currentOdometer", v.getCurrentOdometer());
        m.put("location", v.getLocation());
        m.put("imageUrl", v.getImageUrl());
        m.put("photoUrl", v.getImageUrl());
        m.put("seats", v.getSeats());
        m.put("transmission", v.getTransmission());
        m.put("description", v.getDescription());
        m.put("features", List.of("Standard Package"));
        return m;
    }

    @GetMapping({"/api/vehicles", "/api/v1/vehicles", "/api/vehicles/search", "/api/v1/vehicles/search"})
    public ResponseEntity<?> listAvailable(
            @RequestParam(required = false) String category,
            @RequestParam(required = false) String location,
            @RequestParam(required = false) BigDecimal maxPrice,
            @RequestParam(required = false) String search) {
        List<Map<String, Object>> list = vehicleRepository.findAllByOrderByIdAsc().stream()
                .filter(v -> v.getStatus() != null && "AVAILABLE".equalsIgnoreCase(v.getStatus()))
                .filter(v -> category == null || "ALL".equalsIgnoreCase(category) || category.equalsIgnoreCase(v.getCategory()))
                .filter(v -> location == null || "ALL".equalsIgnoreCase(location) || (v.getLocation() != null && v.getLocation().toLowerCase().contains(location.toLowerCase())))
                .filter(v -> maxPrice == null || v.getDailyRate().compareTo(maxPrice) <= 0)
                .filter(v -> search == null || search.isBlank() || (v.getMake() + " " + v.getModel() + " " + v.getLicensePlate()).toLowerCase().contains(search.toLowerCase()))
                .map(this::toDto)
                .toList();
        return ResponseEntity.ok(Map.of("total", list.size(), "currency", "INR", "vehicles", list));
    }

    @GetMapping({"/api/vehicles/{id}", "/api/v1/vehicles/{id}"})
    public ResponseEntity<?> getById(@PathVariable String id) {
        return vehicleRepository.findById(id)
                .<ResponseEntity<?>>map(v -> ResponseEntity.ok(toDto(v)))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "Vehicle not found")));
    }

    @GetMapping("/api/v1/vehicles/{id}/availability")
    public ResponseEntity<?> checkAvailability(@PathVariable String id) {
        return vehicleRepository.findById(id)
                .<ResponseEntity<?>>map(v -> ResponseEntity.ok(Map.of(
                        "vehicleId", v.getId(),
                        "status", v.getStatus(),
                        "isAvailableForBooking", "AVAILABLE".equalsIgnoreCase(v.getStatus())
                )))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Vehicle not found")));
    }

    @GetMapping({"/api/owner/vehicles", "/api/v1/owner/vehicles"})
    public ResponseEntity<?> ownerList() {
        List<Map<String, Object>> list = vehicleRepository.findAllByOrderByIdAsc().stream().map(this::toDto).toList();
        return ResponseEntity.ok(Map.of("total", list.size(), "currency", "INR", "vehicles", list));
    }

    @PostMapping({"/api/owner/vehicles", "/api/v1/owner/vehicles"})
    public ResponseEntity<?> create(@RequestBody Map<String, Object> body,
                                    @RequestHeader(value = "X-User-Id", required = false) String ownerId) {
        String plate = String.valueOf(body.getOrDefault("licensePlate", body.getOrDefault("registrationNumber", ""))).trim();
        if (plate.isEmpty()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Registration number is required"));
        }
        if (vehicleRepository.findByLicensePlateIgnoreCase(plate).isPresent()) {
            return ResponseEntity.badRequest().body(Map.of("error", "Vehicle with plate " + plate + " already exists"));
        }

        Vehicle v = new Vehicle();
        v.setId("v-" + System.currentTimeMillis());
        v.setOwnerId(ownerId != null && !ownerId.isBlank() ? ownerId : "u-1002");
        v.setMake(String.valueOf(body.getOrDefault("make", "")).trim());
        v.setModel(String.valueOf(body.getOrDefault("model", "")).trim());
        v.setYear(Integer.parseInt(String.valueOf(body.getOrDefault("year", "2024"))));
        v.setLicensePlate(plate);
        v.setCategory(String.valueOf(body.getOrDefault("category", "SUV")).trim());
        v.setFuelType(String.valueOf(body.getOrDefault("fuelType", "Diesel")).trim());
        v.setDailyRate(new BigDecimal(String.valueOf(body.getOrDefault("dailyRate", body.getOrDefault("ratePerDay", "3500")))));
        v.setStatus(String.valueOf(body.getOrDefault("status", "Available")).trim());
        v.setLocation(String.valueOf(body.getOrDefault("location", "Mumbai Central Hub")).trim());
        v.setCurrency("INR");
        v.setCurrentOdometer(0);
        vehicleRepository.save(v);
        return ResponseEntity.status(HttpStatus.CREATED).body(toDto(v));
    }

    @PatchMapping({"/api/v1/vehicles/{id}/status", "/api/v1/owner/vehicles/{id}/status"})
    public ResponseEntity<?> updateStatus(@PathVariable String id, @RequestBody Map<String, String> body) {
        Optional<Vehicle> opt = vehicleRepository.findById(id);
        if (opt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Vehicle not found"));
        }
        Vehicle v = opt.get();
        v.setStatus(body.getOrDefault("status", v.getStatus()));
        vehicleRepository.save(v);
        return ResponseEntity.ok(Map.of("id", v.getId(), "currentStatus", v.getStatus()));
    }

    @DeleteMapping({"/api/owner/vehicles/{id}", "/api/v1/owner/vehicles/{id}"})
    public ResponseEntity<?> delete(@PathVariable String id) {
        Optional<Vehicle> opt = vehicleRepository.findById(id);
        if (opt.isEmpty()) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("error", "Vehicle not found"));
        }
        Vehicle v = opt.get();
        if ("RESERVED".equalsIgnoreCase(v.getStatus()) || "IN_USE".equalsIgnoreCase(v.getStatus())) {
            return ResponseEntity.badRequest().body(Map.of("error", "Cannot delete vehicle with active or confirmed bookings."));
        }
        vehicleRepository.deleteById(id);
        return ResponseEntity.ok(Map.of("message", "Vehicle removed from fleet", "vehicleId", id));
    }
}

