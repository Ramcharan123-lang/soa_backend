package com.driveease.booking.controller;

import com.driveease.booking.entity.Booking;
import com.driveease.booking.repository.BookingRepository;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.client.RestTemplate;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.*;

@RestController
@CrossOrigin(origins = "*")
public class BookingController {

    private final BookingRepository bookingRepository;
    private final RestTemplate restTemplate;

    public BookingController(BookingRepository bookingRepository, RestTemplate restTemplate) {
        this.bookingRepository = bookingRepository;
        this.restTemplate = restTemplate;
    }

    private Map<String, Object> toDto(Booking b) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", b.getId());
        m.put("userId", b.getUserId());
        m.put("vehicleId", b.getVehicleId());
        m.put("vehicleInfo", b.getVehicleInfo());
        m.put("vehicleName", b.getVehicleInfo());
        m.put("startDate", b.getStartDate().toString());
        m.put("endDate", b.getEndDate().toString());
        m.put("pickupLocation", b.getPickupLocation());
        m.put("returnLocation", b.getReturnLocation());
        m.put("durationDays", b.getDurationDays());
        m.put("dailyRate", b.getDailyRate());
        m.put("totalAmount", Map.of("amount", b.getTotalAmount(), "currency", "INR"));
        m.put("amount", Map.of("amount", b.getTotalAmount(), "currency", "INR"));
        m.put("status", b.getStatus());
        m.put("currency", "INR");
        return m;
    }

    @PostMapping({"/api/customer/bookings", "/api/v1/customer/bookings"})
    @Transactional
    public ResponseEntity<?> createBooking(@RequestBody Map<String, String> body,
                                           @RequestHeader(value = "X-User-Id", required = false) String userId) {
        String vehicleId = body.get("vehicleId");
        String startStr = body.getOrDefault("startDate", body.get("pickupDate"));
        String endStr = body.getOrDefault("endDate", body.get("returnDate"));
        if (vehicleId == null || startStr == null || endStr == null) {
            return ResponseEntity.badRequest().body(Map.of("message", "Missing required reservation parameters"));
        }

        OffsetDateTime start = OffsetDateTime.parse(startStr);
        OffsetDateTime end = OffsetDateTime.parse(endStr);
        if (!end.isAfter(start)) {
            return ResponseEntity.badRequest().body(Map.of("message", "Return date must be after pickup date"));
        }

        if (!bookingRepository.findOverlappingBookings(vehicleId, start, end).isEmpty()) {
            return ResponseEntity.status(HttpStatus.CONFLICT).body(Map.of(
                    "status", 409,
                    "errorCode", "BOOKING_OVERLAP_CONFLICT",
                    "message", "Vehicle is already reserved for the selected date range."
            ));
        }

        @SuppressWarnings("unchecked")
        Map<String, Object> vehicle = restTemplate.getForObject("http://VEHICLE-SERVICE/api/v1/vehicles/" + vehicleId, Map.class);
        if (vehicle == null) {
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "Vehicle not found"));
        }

        BigDecimal rate = new BigDecimal(String.valueOf(vehicle.get("dailyRate")));
        long hours = Math.max(24, Duration.between(start, end).toHours());
        BigDecimal days = BigDecimal.valueOf(hours / 24.0).setScale(1, RoundingMode.HALF_UP);
        BigDecimal subtotal = rate.multiply(days).setScale(2, RoundingMode.HALF_UP);
        BigDecimal tax = subtotal.multiply(new BigDecimal("0.18")).setScale(2, RoundingMode.HALF_UP);
        BigDecimal total = subtotal.add(tax);

        Booking b = new Booking();
        b.setId("b-" + System.currentTimeMillis());
        b.setUserId(userId != null ? userId : "u-1001");
        b.setOwnerId(String.valueOf(vehicle.getOrDefault("ownerId", "u-1002")));
        b.setUserName("Customer");
        b.setUserEmail("customer@gmail.com");
        b.setVehicleId(vehicleId);
        b.setVehicleInfo(vehicle.get("make") + " " + vehicle.get("model") + " (" + vehicle.get("licensePlate") + ")");
        b.setStartDate(start);
        b.setEndDate(end);
        b.setPickupLocation(body.getOrDefault("pickupLocation", String.valueOf(vehicle.getOrDefault("location", "Mumbai Central Hub"))));
        b.setReturnLocation(body.getOrDefault("returnLocation", b.getPickupLocation()));
        b.setDurationDays(days);
        b.setDailyRate(rate);
        b.setSubtotal(subtotal);
        b.setTaxAmount(tax);
        b.setTotalAmount(total);
        b.setStatus("CONFIRMED");
        b.setCreatedAt(OffsetDateTime.now());
        bookingRepository.save(b);

        return ResponseEntity.status(HttpStatus.CREATED).body(toDto(b));
    }

    @GetMapping({"/api/customer/bookings", "/api/v1/customer/bookings"})
    public ResponseEntity<?> customerBookings(@RequestHeader(value = "X-User-Id", required = false) String userId) {
        List<Map<String, Object>> list = bookingRepository.findByUserIdOrderByCreatedAtDesc(userId != null ? userId : "")
                .stream().map(this::toDto).toList();
        return ResponseEntity.ok(Map.of("total", list.size(), "currency", "INR", "bookings", list));
    }

    @GetMapping({"/api/owner/bookings", "/api/v1/owner/bookings"})
    public ResponseEntity<?> ownerBookings() {
        List<Map<String, Object>> list = bookingRepository.findAllByOrderByCreatedAtDesc().stream().map(this::toDto).toList();
        return ResponseEntity.ok(Map.of("total", list.size(), "currency", "INR", "bookings", list));
    }

    @PostMapping({"/api/bookings/{id}/cancel", "/api/v1/bookings/{id}/cancel"})
    public ResponseEntity<?> cancelBooking(@PathVariable String id) {
        Optional<Booking> opt = bookingRepository.findById(id);
        if (opt.isEmpty()) return ResponseEntity.status(HttpStatus.NOT_FOUND).body(Map.of("message", "Booking not found"));
        Booking b = opt.get();
        b.setStatus("CANCELLED");
        bookingRepository.save(b);
        return ResponseEntity.ok(Map.of("message", "Booking cancelled successfully", "booking", toDto(b)));
    }
}

